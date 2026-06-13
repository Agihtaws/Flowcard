import { createClient } from '@supabase/supabase-js'
import { SUPABASE_URL, SUPABASE_SERVICE_KEY } from './config.js'
import logger from './logger.js'

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

export async function testSupabaseConnection() {
  try {
    const { error } = await supabase.from('cards').select('id').limit(1)

    if (error && error.code !== 'PGRST116') throw error
    logger.info('Supabase connection verified ✅')
    return true
  } catch (err) {
    logger.error('Supabase connection failed ❌', { error: err.message })
    throw err
  }
}

export default supabase