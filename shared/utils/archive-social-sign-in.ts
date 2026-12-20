export const archiveSocialSignIns = {
  x: { label: 'X', url: 'https://x.com/login' },
  instagram: { label: 'Instagram', url: 'https://www.instagram.com/accounts/login/' },
  facebook: { label: 'Facebook', url: 'https://www.facebook.com/login/' }
} as const
export type ArchiveSocialSignIn = keyof typeof archiveSocialSignIns
export const archiveCookieByteLimit = 512 * 1024
