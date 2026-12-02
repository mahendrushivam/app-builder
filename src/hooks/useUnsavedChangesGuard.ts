import { useEffect } from 'react'
import { useBlocker } from 'react-router-dom'
import type { Blocker } from 'react-router-dom'

/**
 * Protects unsaved edits:
 *  - leaving the page in-app (links, back button, programmatic) is blocked and the
 *    returned blocker is in state "blocked" so the page can show its own
 *    "unsaved changes" dialog and then proceed() or reset();
 *  - closing/reloading the tab triggers the browser's native prompt.
 *
 * Logging out goes through the same prompt: NavBar navigates to /login
 * with state { logout: true } *before* clearing the session (review
 * decision 4). A redirect to /login after the session has already expired
 * is never blocked; "stay" would just loop.
 * Requires a data router (createBrowserRouter / createMemoryRouter).
 */
/** Navigation state NavBar sends when the user clicks "Log out". */
export const LOGOUT_STATE = { logout: true } as const

function isLogout(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { logout?: unknown }).logout === true
}

export function useUnsavedChangesGuard(dirty: boolean): Blocker {
  const blocker = useBlocker(
    // Only leaving the page counts: ?tab= changes keep the page (and its
    // draft) mounted, so switching tabs never prompts.
    ({ currentLocation, nextLocation }) =>
      dirty &&
      currentLocation.pathname !== nextLocation.pathname &&
      (nextLocation.pathname !== '/login' || isLogout(nextLocation.state)),
  )

  useEffect(() => {
    if (!dirty) return
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault()
      // Required by some browsers to show the prompt.
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [dirty])

  return blocker
}
