
import { createClient } from '@supabase/supabase-js'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  // Fail loudly at boot, not silently at runtime
  console.error('Supabase env missing: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY')
}

export const supabase = createClient(url, anonKey, {
  auth: { persistSession: false }, // wallet IS the identity; no Supabase auth sessions
})

/**
 * The ONE realtime entry point — every live feature goes through here,
 * so realtime usage stays auditable.
 *
 * subscribeToTable('cards', { filter: 'id=eq.2' }, (payload) => { ... })
 * Returns an unsubscribe function — always call it in useEffect cleanup.
 */
export function subscribeToTable(table, { event = '*', filter } = {}, onChange) {
  const channel = supabase
    .channel(`rt:${table}:${filter || 'all'}:${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event, schema: 'public', table, ...(filter ? { filter } : {}) },
      onChange
    )
    .subscribe()

  return () => supabase.removeChannel(channel)
}