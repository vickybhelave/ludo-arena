import { tickWatchdog } from './rooms.js';

export function startWatchdog(io) {
  const timer = setInterval(() => {
    try { tickWatchdog(io); }
    catch (err) { console.error('watchdog:', err.message); }
  }, 4000);
  timer.unref?.();
  return timer;
}
