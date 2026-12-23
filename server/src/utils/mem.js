import { nanoid } from 'nanoid';
export const mem = { users: [], games: [] };
export function memId() { return nanoid(12); }
