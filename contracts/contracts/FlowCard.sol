// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title FlowCard (v2)
 * @author FlowCard Team
 * @notice Programmable salary and budget cards powered by ERC-7710 delegation
 * @dev v2 changes:
 *      1. topUp() now authorizes the card's ISSUER as well as agentAddress.
 *         When the Alice→Bob→Carol delegation chain is redeemed, the
 *         DelegationManager makes the ISSUER's smart account perform the call,
 *         so msg.sender == cards[cardId].issuer.
 *      2. topUp() and batchTopUp() now require status == ACTIVE.
 */
contract FlowCard is ReentrancyGuard, Ownable, Pausable {
    using SafeERC20 for IERC20;

    // Sepolia USDC: 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238
    IERC20 public immutable usdc;

    address public agentAddress;

    // demo: 120s (2 min = "1 month") | prod: 2592000s (30 days)
    uint256 public topUpInterval;

    enum CardStatus { ACTIVE, PAUSED, REVOKED }
    enum TxType { TOPUP, SPEND }

    struct Card {
        uint256 id;
        address issuer;
        address holder;
        string  name;
        uint256 monthlyAmount;
        uint256 currentBalance;
        uint256 totalSpentEver;
        uint256 spentThisInterval;
        uint256 lastTopUpAt;
        uint256 nextTopUpAt;
        CardStatus status;
        uint256 createdAt;
    }

    struct Transaction {
        uint256 id;
        uint256 cardId;
        address from;
        address to;
        uint256 amount;
        string  note;
        TxType  txType;
        uint256 timestamp;
        bytes32 txHash; // reference hash for frontend linking
    }

    uint256 private _cardCounter;
    uint256 private _txCounter;

    mapping(uint256 => Card)        public cards;
    mapping(uint256 => Transaction) public transactions;
    mapping(address => uint256[])   private _issuerCards;
    mapping(address => uint256)     private _holderCard;
    mapping(address => bool)        private _hasCard;
    mapping(uint256 => uint256[])   private _cardTransactions;

    // Notification thresholds in basis points
    uint256 public constant LOW_BALANCE_THRESHOLD_1 = 8000; // 80%
    uint256 public constant LOW_BALANCE_THRESHOLD_2 = 9000; // 90%
    uint256 public constant BASIS_POINTS = 10000;

    // ── Events ──
    event CardCreated(uint256 indexed cardId, address indexed issuer, address indexed holder, string name, uint256 monthlyAmount, uint256 nextTopUpAt);
    event CardFunded(uint256 indexed cardId, uint256 amount, uint256 newBalance);
    event Spent(uint256 indexed cardId, uint256 indexed txId, address indexed to, uint256 amount, string note, uint256 remainingBalance);
    event TopUpExecuted(uint256 indexed cardId, uint256 amount, uint256 newBalance, uint256 nextTopUpAt);
    event NoteUpdated(uint256 indexed cardId, uint256 indexed txId, string newNote);
    event CardStatusChanged(uint256 indexed cardId, CardStatus newStatus);
    event BalanceWarning(uint256 indexed cardId, address indexed holder, uint256 remainingBalance, uint256 monthlyAmount, uint256 percentUsed);
    event AgentAddressUpdated(address newAgent);
    event TopUpIntervalUpdated(uint256 newInterval);

    // ── Errors ──
    error NotIssuer(uint256 cardId, address caller);
    error NotHolder(uint256 cardId, address caller);
    error NotAgent(address caller);
    error NotAuthorizedForTopUp(uint256 cardId, address caller);
    error CardNotActive(uint256 cardId);
    error CardRevoked(uint256 cardId);
    error InsufficientBalance(uint256 available, uint256 requested);
    error HolderAlreadyHasCard(address holder);
    error CardNotFound(uint256 cardId);
    error TopUpNotDue(uint256 cardId, uint256 nextTopUpAt, uint256 currentTime);
    error InvalidAmount();
    error InvalidAddress();
    error ZeroInterval();
    error NotTxOwner(uint256 txId, address caller);

    constructor(
        address _usdc,
        address _agentAddress,
        uint256 _topUpInterval
    ) Ownable(msg.sender) {
        if (_usdc == address(0)) revert InvalidAddress();
        if (_agentAddress == address(0)) revert InvalidAddress();
        if (_topUpInterval == 0) revert ZeroInterval();

        usdc = IERC20(_usdc);
        agentAddress = _agentAddress;
        topUpInterval = _topUpInterval;
    }

    // ── Modifiers ──

    modifier onlyIssuer(uint256 cardId) {
        if (cards[cardId].issuer != msg.sender) revert NotIssuer(cardId, msg.sender);
        _;
    }

    modifier onlyHolder(uint256 cardId) {
        if (cards[cardId].holder != msg.sender) revert NotHolder(cardId, msg.sender);
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agentAddress) revert NotAgent(msg.sender);
        _;
    }

    // topUp may be called by agent OR card's issuer.
    // Issuer path: DelegationManager → issuer smart account → this contract.
    modifier onlyTopUpAuthorized(uint256 cardId) {
        if (msg.sender != agentAddress && msg.sender != cards[cardId].issuer) {
            revert NotAuthorizedForTopUp(cardId, msg.sender);
        }
        _;
    }

    modifier cardExists(uint256 cardId) {
        if (cardId == 0 || cardId > _cardCounter) revert CardNotFound(cardId);
        _;
    }

    modifier cardActive(uint256 cardId) {
        if (cards[cardId].status != CardStatus.ACTIVE) revert CardNotActive(cardId);
        _;
    }

    // ════════════════════════════════════════════════
    //  ISSUER FUNCTIONS
    // ════════════════════════════════════════════════

    /// @notice Create a new card for a holder
    /// @param monthlyAmount USDC per top-up interval (6 decimals)
    /// @param initialFund   Initial USDC to fund immediately (0 = skip)
    function createCard(
        address holder,
        string calldata name,
        uint256 monthlyAmount,
        uint256 initialFund
    ) external whenNotPaused nonReentrant returns (uint256 cardId) {
        if (holder == address(0)) revert InvalidAddress();
        if (holder == msg.sender) revert InvalidAddress();
        if (monthlyAmount == 0) revert InvalidAmount();
        if (_hasCard[holder]) revert HolderAlreadyHasCard(holder);

        unchecked { _cardCounter++; }
        cardId = _cardCounter;

        uint256 nowTime = block.timestamp;
        uint256 nextTopUp = nowTime + topUpInterval;

        cards[cardId] = Card({
            id:                 cardId,
            issuer:             msg.sender,
            holder:             holder,
            name:               name,
            monthlyAmount:      monthlyAmount,
            currentBalance:     0,
            totalSpentEver:     0,
            spentThisInterval:  0,
            lastTopUpAt:        nowTime,
            nextTopUpAt:        nextTopUp,
            status:             CardStatus.ACTIVE,
            createdAt:          nowTime
        });

        _issuerCards[msg.sender].push(cardId);
        _holderCard[holder] = cardId;
        _hasCard[holder] = true;

        emit CardCreated(cardId, msg.sender, holder, name, monthlyAmount, nextTopUp);

        if (initialFund > 0) {
            _fundCard(cardId, initialFund);
        }
    }

    /// @notice Issuer adds USDC balance to an existing card
    function fundCard(
        uint256 cardId,
        uint256 amount
    ) external cardExists(cardId) onlyIssuer(cardId) nonReentrant whenNotPaused {
        if (cards[cardId].status == CardStatus.REVOKED) revert CardRevoked(cardId);
        if (amount == 0) revert InvalidAmount();
        _fundCard(cardId, amount);
    }

    /// @notice Pause a card — stops auto top-up; holder can still spend existing balance
    function pauseCard(uint256 cardId) external cardExists(cardId) onlyIssuer(cardId) {
        if (cards[cardId].status == CardStatus.REVOKED) revert CardRevoked(cardId);
        cards[cardId].status = CardStatus.PAUSED;
        emit CardStatusChanged(cardId, CardStatus.PAUSED);
    }

    /// @notice Resume a paused card
    function resumeCard(uint256 cardId) external cardExists(cardId) onlyIssuer(cardId) {
        if (cards[cardId].status == CardStatus.REVOKED) revert CardRevoked(cardId);
        cards[cardId].status = CardStatus.ACTIVE;
        emit CardStatusChanged(cardId, CardStatus.ACTIVE);
    }

    /// @notice Permanently revoke a card — remaining balance returned to issuer
    function revokeCard(uint256 cardId) external cardExists(cardId) onlyIssuer(cardId) nonReentrant {
        Card storage card = cards[cardId];
        if (card.status == CardStatus.REVOKED) revert CardRevoked(cardId);

        uint256 remaining = card.currentBalance;
        card.status = CardStatus.REVOKED;
        card.currentBalance = 0;

        if (remaining > 0) {
            usdc.safeTransfer(card.issuer, remaining);
        }

        _hasCard[card.holder] = false;
        emit CardStatusChanged(cardId, CardStatus.REVOKED);
    }

    // ════════════════════════════════════════════════
    //  CARDHOLDER FUNCTIONS
    // ════════════════════════════════════════════════

    /// @notice Spend from card balance — transfers USDC directly to recipient
    function spend(
        address to,
        uint256 amount,
        string calldata note
    ) external nonReentrant whenNotPaused returns (uint256 txId) {
        if (!_hasCard[msg.sender]) revert CardNotFound(0);
        uint256 cardId = _holderCard[msg.sender];

        Card storage card = cards[cardId];

        if (card.status != CardStatus.ACTIVE) revert CardNotActive(cardId);
        if (to == address(0)) revert InvalidAddress();
        if (amount == 0) revert InvalidAmount();
        if (amount > card.currentBalance) revert InsufficientBalance(card.currentBalance, amount);

        card.currentBalance    -= amount;
        card.totalSpentEver    += amount;
        card.spentThisInterval += amount;

        unchecked { _txCounter++; }
        txId = _txCounter;

        transactions[txId] = Transaction({
            id:        txId,
            cardId:    cardId,
            from:      msg.sender,
            to:        to,
            amount:    amount,
            note:      note,
            txType:    TxType.SPEND,
            timestamp: block.timestamp,
            txHash:    bytes32(0)
        });

        _cardTransactions[cardId].push(txId);

        usdc.safeTransfer(to, amount);
        emit Spent(cardId, txId, to, amount, note, card.currentBalance);
        _checkBalanceWarning(cardId);
    }

    /// @notice Add or update a note on a transaction (holder only)
    function updateNote(uint256 txId, string calldata note) external {
        Transaction storage txn = transactions[txId];
        if (txn.id == 0) revert CardNotFound(txId);

        uint256 cardId = txn.cardId;
        if (cards[cardId].holder != msg.sender) revert NotHolder(cardId, msg.sender);

        txn.note = note;
        emit NoteUpdated(cardId, txId, note);
    }

    // ════════════════════════════════════════════════
    //  A2A AGENT / DELEGATION FUNCTIONS
    // ════════════════════════════════════════════════

    /**
     * @notice Execute the periodic top-up for a card.
     * @dev Callable by agentAddress (fallback) OR the card's issuer (ERC-7710 path).
     *      Timing is enforced on-chain — nobody can top up early.
     */
    function topUp(
        uint256 cardId
    )
        external
        cardExists(cardId)
        onlyTopUpAuthorized(cardId)
        nonReentrant
        whenNotPaused
        returns (uint256 txId)
    {
        Card storage card = cards[cardId];

        if (card.status != CardStatus.ACTIVE) revert CardNotActive(cardId);
        if (block.timestamp < card.nextTopUpAt) revert TopUpNotDue(cardId, card.nextTopUpAt, block.timestamp);

        uint256 amount = card.monthlyAmount;

        usdc.safeTransferFrom(card.issuer, address(this), amount);

        card.currentBalance    += amount;
        card.spentThisInterval  = 0;
        card.lastTopUpAt        = block.timestamp;
        card.nextTopUpAt        = block.timestamp + topUpInterval;

        unchecked { _txCounter++; }
        txId = _txCounter;

        transactions[txId] = Transaction({
            id:        txId,
            cardId:    cardId,
            from:      card.issuer,
            to:        card.holder,
            amount:    amount,
            note:      "Monthly top-up",
            txType:    TxType.TOPUP,
            timestamp: block.timestamp,
            txHash:    bytes32(0)
        });

        _cardTransactions[cardId].push(txId);
        emit TopUpExecuted(cardId, amount, card.currentBalance, card.nextTopUpAt);
    }

    /// @notice Batch top-up — skips cards that aren't due or aren't ACTIVE (no revert)
    function batchTopUp(uint256[] calldata cardIds) external onlyAgent nonReentrant whenNotPaused {
        for (uint256 i = 0; i < cardIds.length;) {
            Card storage card = cards[cardIds[i]];
            if (card.status == CardStatus.ACTIVE && block.timestamp >= card.nextTopUpAt) {
                uint256 amount = card.monthlyAmount;

                usdc.safeTransferFrom(card.issuer, address(this), amount);

                card.currentBalance    += amount;
                card.spentThisInterval  = 0;
                card.lastTopUpAt        = block.timestamp;
                card.nextTopUpAt        = block.timestamp + topUpInterval;

                unchecked { _txCounter++; }
                uint256 txId = _txCounter;

                transactions[txId] = Transaction({
                    id:        txId,
                    cardId:    cardIds[i],
                    from:      card.issuer,
                    to:        card.holder,
                    amount:    amount,
                    note:      "Monthly top-up",
                    txType:    TxType.TOPUP,
                    timestamp: block.timestamp,
                    txHash:    bytes32(0)
                });

                _cardTransactions[cardIds[i]].push(txId);
                emit TopUpExecuted(cardIds[i], amount, card.currentBalance, card.nextTopUpAt);
            }
            unchecked { i++; }
        }
    }

    // ════════════════════════════════════════════════
    //  OWNER / ADMIN FUNCTIONS
    // ════════════════════════════════════════════════

    function setAgentAddress(address newAgent) external onlyOwner {
        if (newAgent == address(0)) revert InvalidAddress();
        agentAddress = newAgent;
        emit AgentAddressUpdated(newAgent);
    }

    /// @param newInterval Seconds between top-ups (120 = demo, 2592000 = prod)
    function setTopUpInterval(uint256 newInterval) external onlyOwner {
        if (newInterval == 0) revert ZeroInterval();
        topUpInterval = newInterval;
        emit TopUpIntervalUpdated(newInterval);
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    // ════════════════════════════════════════════════
    //  VIEW FUNCTIONS
    // ════════════════════════════════════════════════

    function getCard(uint256 cardId) external view cardExists(cardId) returns (Card memory) {
        return cards[cardId];
    }

    function getHolderCardId(address holder) external view returns (uint256) {
        if (!_hasCard[holder]) revert CardNotFound(0);
        return _holderCard[holder];
    }

    function hasCard(address holder) external view returns (bool) {
        return _hasCard[holder];
    }

    function getIssuerCards(address issuer) external view returns (uint256[] memory) {
        return _issuerCards[issuer];
    }

    function getCardTransactionIds(uint256 cardId) external view cardExists(cardId) returns (uint256[] memory) {
        return _cardTransactions[cardId];
    }

    function getTransaction(uint256 txId) external view returns (Transaction memory) {
        if (transactions[txId].id == 0) revert CardNotFound(txId);
        return transactions[txId];
    }

    /// @notice Get paginated card transactions, newest first (max 50 per call)
    function getCardTransactions(
        uint256 cardId,
        uint256 offset,
        uint256 limit
    ) external view cardExists(cardId) returns (Transaction[] memory) {
        uint256[] storage txIds = _cardTransactions[cardId];
        uint256 total = txIds.length;

        if (offset >= total) return new Transaction[](0);

        uint256 cap = limit > 50 ? 50 : limit;
        uint256 end = offset + cap;
        if (end > total) end = total;

        uint256 resultLen = end - offset;
        Transaction[] memory result = new Transaction[](resultLen);

        for (uint256 i = 0; i < resultLen;) {
            result[i] = transactions[txIds[total - 1 - offset - i]];
            unchecked { i++; }
        }

        return result;
    }

    /// @return balance Current spendable balance
    /// @return monthlyAmount USDC per top-up interval
    /// @return spentThisInterval Amount spent in current interval
    /// @return percentUsed Basis points spent this interval (0-10000)
    /// @return nextTopUpAt Timestamp of next scheduled top-up
    function getCardBalance(uint256 cardId) external view cardExists(cardId) returns (
        uint256 balance,
        uint256 monthlyAmount,
        uint256 spentThisInterval,
        uint256 percentUsed,
        uint256 nextTopUpAt
    ) {
        Card storage card = cards[cardId];
        balance           = card.currentBalance;
        monthlyAmount     = card.monthlyAmount;
        spentThisInterval = card.spentThisInterval;
        nextTopUpAt       = card.nextTopUpAt;

        if (card.monthlyAmount > 0) {
            percentUsed = (card.spentThisInterval * BASIS_POINTS) / card.monthlyAmount;
        }
    }

    function isTopUpDue(uint256 cardId) external view cardExists(cardId) returns (bool) {
        return block.timestamp >= cards[cardId].nextTopUpAt;
    }

    function totalCards() external view returns (uint256) { return _cardCounter; }
    function totalTransactions() external view returns (uint256) { return _txCounter; }

    // ════════════════════════════════════════════════
    //  INTERNAL FUNCTIONS
    // ════════════════════════════════════════════════

    function _fundCard(uint256 cardId, uint256 amount) internal {
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        cards[cardId].currentBalance += amount;
        emit CardFunded(cardId, amount, cards[cardId].currentBalance);
    }

    function _checkBalanceWarning(uint256 cardId) internal {
        Card storage card = cards[cardId];
        if (card.monthlyAmount == 0) return;

        uint256 percentUsed = (card.spentThisInterval * BASIS_POINTS) / card.monthlyAmount;

        if (percentUsed >= LOW_BALANCE_THRESHOLD_1) {
            // fires for both 80%+ and 90%+ thresholds
            emit BalanceWarning(cardId, card.holder, card.currentBalance, card.monthlyAmount, percentUsed);
        }
    }
}