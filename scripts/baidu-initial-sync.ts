import { runBaiduSync } from '../server/services/baidu-sync'

// A first backup uses the same pause setting, daily claim and file receipts as the timer.
await runBaiduSync(new Date(), undefined, true)
