// hooks/useRole.js
// Detects what the connected wallet IS: an issuer (has issued cards), a
// holder (owns a card), both, or new. Drives all routing.

'use client'

import { useEffect, useState } from 'react'
import { getIssuerCards, getHolderCard } from '@/lib/api'
import { normalizeCard } from '@/hooks/useCard'

export function useRole(address) {
  const [state, setState] = useState({
    loading: true,
    isIssuer: false,
    isHolder: false,
    issuedCards: [],
    holderCard: null,
  })

  useEffect(() => {
    if (!address) {
      setState({ loading: false, isIssuer: false, isHolder: false, issuedCards: [], holderCard: null })
      return
    }
    let cancelled = false
    setState((s) => ({ ...s, loading: true }))

    Promise.allSettled([getIssuerCards(address), getHolderCard(address)]).then(
      ([issuerRes, holderRes]) => {
        if (cancelled) return
        const issued =
          issuerRes.status === 'fulfilled'
            ? (issuerRes.value?.cards || issuerRes.value || []).map(normalizeCard)
            : []
        const holderRaw =
          holderRes.status === 'fulfilled' ? holderRes.value?.card || holderRes.value : null
        const holderCard = holderRaw?.id ? normalizeCard(holderRaw) : null

        setState({
          loading: false,
          isIssuer: issued.length > 0,
          isHolder: !!holderCard,
          issuedCards: issued,
          holderCard,
        })
      }
    )
    return () => { cancelled = true }
  }, [address])

  return state
}