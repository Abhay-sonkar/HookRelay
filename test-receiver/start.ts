import { createReceiver } from './receiver.js';

const [secret, mode = '200'] = process.argv.slice(2);
if (!secret) throw new Error('Usage: npm run receiver -- <secret> [200|500|429|hang|slow|recover]');
createReceiver(secret, mode, console.log).listen(4000, () => console.log(`receiver on :4000, mode ${mode}`));
