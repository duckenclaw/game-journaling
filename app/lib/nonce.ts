import { createContext, useContext } from "react";

/** The per-request CSP nonce for inline scripts; set by entry.server, undefined in the browser. */
export const NonceContext = createContext<string | undefined>(undefined);

export const useNonce = () => useContext(NonceContext);
