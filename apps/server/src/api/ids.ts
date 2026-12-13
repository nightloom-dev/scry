import { z } from 'zod';

/** A row id (incidents, watches, ...): the server's own uuid. */
export const Uuid = z.uuid();
