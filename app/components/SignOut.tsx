import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Form } from "react-router";

/** Asks before signing out. Without JavaScript the button signs out straight away. */
export function SignOut({ label = "Sign out", className, buttonClass }: { label?: string; className?: string; buttonClass?: string }) {
  const [asking, setAsking] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (asking) dialog.current?.showModal();
  }, [asking]);

  return (
    <>
      <Form
        method="post"
        action="/sign-out"
        className={className}
        onSubmit={(e) => {
          e.preventDefault();
          setAsking(true);
        }}
      >
        <button type="submit" className={buttonClass}>
          {label}
        </button>
      </Form>
      {/* In the body, because the phone menu that holds the button closes when a dialog opens. */}
      {asking &&
        createPortal(
          <dialog
            ref={dialog}
            className="confirm"
            aria-labelledby="sign-out-title"
            onClose={() => setAsking(false)}
            onClick={(e) => {
              if (e.target === e.currentTarget) e.currentTarget.close(); // the backdrop
            }}
          >
            <div className="confirm-body">
              <h2 id="sign-out-title">Sign out?</h2>
              <p>You'll need to sign in again to edit the wiki.</p>
              <div className="confirm-actions">
                <button type="button" className="button" autoFocus onClick={() => dialog.current?.close()}>
                  Cancel
                </button>
                <Form method="post" action="/sign-out" onSubmit={() => dialog.current?.close()}>
                  <button type="submit" className="button button-primary">
                    Sign out
                  </button>
                </Form>
              </div>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}
