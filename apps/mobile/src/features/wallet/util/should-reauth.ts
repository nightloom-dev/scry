/** §3.4: смена сети при подключённом кошельке → повторный authorize + SIWS (один раз, из корня MainActivity). */
export function shouldReauth(prevNet: string, net: string, connected: boolean) {
  return prevNet !== net && connected
}
