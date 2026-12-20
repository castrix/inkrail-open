import { resolve } from 'node:path'

// The launcher may have a different PATH from the interactive terminal.
// Only known locations can be selected by the setup receipt.
export const jdkVersion = '17.0.21.1_2'
export function javaTool(root, provider, name = 'java') {
  if (provider === 'home' && process.env.JAVA_HOME) return resolve(process.env.JAVA_HOME, 'bin', name + (process.platform === 'win32' ? '.exe' : ''))
  if (provider !== 'local') return name
  const home = resolve(root, 'jdk-' + jdkVersion, process.platform === 'darwin' ? 'Contents/Home' : '.')
  return resolve(home, 'bin', name + (process.platform === 'win32' ? '.exe' : ''))
}
