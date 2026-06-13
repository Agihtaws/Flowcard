import { Router } from 'express'
import { isAddress } from 'viem'
import { asyncHandler } from '../middleware/errorHandler.js'
import supabase from '../../utils/supabase.js'

const router = Router()

router.get(
  '/:address',
  asyncHandler(async (req, res) => {
    const { address } = req.params
    if (!isAddress(address)) {
      return res.status(400).json({ success: false, error: 'INVALID_ADDRESS' })
    }

    let query = supabase
      .from('notifications')
      .select('*')
      .eq('recipient_address', address.toLowerCase())
      .order('created_at', { ascending: false })
      .limit(100)

    if (req.query.unread === 'true') query = query.eq('read', false)

    const { data, error } = await query
    if (error) throw new Error(`Supabase error: ${error.message}`)

    return res.json({ success: true, notifications: data || [] })
  })
)

router.get(
  '/:address/count',
  asyncHandler(async (req, res) => {
    const { address } = req.params
    if (!isAddress(address)) {
      return res.status(400).json({ success: false, error: 'INVALID_ADDRESS' })
    }

    const { count, error } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('recipient_address', address.toLowerCase())
      .eq('read', false)

    if (error) throw new Error(`Supabase error: ${error.message}`)
    return res.json({ success: true, unread: count || 0 })
  })
)

router.patch(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id)
    if (isNaN(id)) return res.status(400).json({ success: false, error: 'INVALID_ID' })

    const { error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('id', id)

    if (error) throw new Error(`Supabase error: ${error.message}`)
    return res.json({ success: true })
  })
)

router.patch(
  '/:address/read-all',
  asyncHandler(async (req, res) => {
    const { address } = req.params
    if (!isAddress(address)) {
      return res.status(400).json({ success: false, error: 'INVALID_ADDRESS' })
    }

    const { error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('recipient_address', address.toLowerCase())
      .eq('read', false)

    if (error) throw new Error(`Supabase error: ${error.message}`)
    return res.json({ success: true })
  })
)

export default router