// Cookie holding the country to return to after Google sign-in (TASKS P1-20).
export const GOOGLE_RETURN_COOKIE = "_google_return"

// Cookie holding the `state` value of the Google sign-in this browser started.
// Medusa keeps the state only on the server, so without this cookie anyone
// could send a victim to the callback URL of the attacker's own Google sign-in
// and sign the victim in as the attacker (login CSRF; TASKS F-142).
export const GOOGLE_STATE_COOKIE = "_google_state"
