"use client"

import { startTransition, useEffect, useRef, type FormEvent } from "react"

// React 19 empties an uncontrolled form after every `<form action>` has run,
// even when the server answered with an error: a wrong password or a mistyped
// price wiped everything the vendor had typed (F-262, found on the local
// staging). This keeps the typed values: the form is submitted from
// `onSubmit` (the submit button's own name and value are still sent, as
// `intent` needs), inside a transition so `useActionState`'s pending flag
// still works. `resetOnSuccess` empties the form after an answer with `info`
// (the "add product" form, which is for the next product).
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
