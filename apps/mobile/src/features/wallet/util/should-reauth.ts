/** A network switch while a wallet is connected triggers one re-authorize + SIWS (from the MainActivity root). */
export function shouldReauth(prevNet: string, net: string, connected: boolean) {
  return prevNet !== net && connected
}
