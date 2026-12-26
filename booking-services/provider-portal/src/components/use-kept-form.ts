"use client"

import { startTransition, useEffect, useRef, type FormEvent } from "react"

// React 19 empties an uncontrolled form after every `<form action>` has run,
// even when the server answered with an error: a walk-in refused for its time
// lost the name, phone and notes already typed (F-267; the vendor portal's
// F-263, same helper). This keeps the typed values: the form is submitted from
// `onSubmit`, inside a transition so `useActionState`'s pending flag still
// works. `resetOnSuccess` empties the form after an answer with `info` (the
// walk-in form, which is then for the next customer).
export function useKeptForm(
  state: { error?: string; info?: string },
  action: (data: FormData) => void,
  options: { resetOnSuccess?: boolean } = {}
) {
  const ref = useRef<HTMLFormElement>(null)
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLElement | null
    const data = new FormData(event.currentTarget, submitter)
    startTransition(() => action(data))
  }
  useEffect(() => {
    if (options.resetOnSuccess && state.info) ref.current?.reset()
  }, [state, options.resetOnSuccess])
  return { ref, onSubmit }
}
