// The Postgres driver (pg 8) treats sslmode=prefer/require/verify-ca as verify-full:
// encrypted, and the server's certificate is checked. pg 9 will give them their
// weaker libpq meaning, and until then it logs a warning on every connection.
// Asking for verify-full by name keeps today's protection and quiets the log.
export function strictSsl(url: string | undefined): string | undefined {
  return url?.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|$)/, "$1verify-full");
}
