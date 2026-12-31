import { z } from 'zod';
import { ADMIN_ACTIVITY_KINDS } from '../notifications.types.js';

export const markActivitiesReadSchema = z
  .object({
    all: z.boolean().optional(),
    ids: z.array(z.string().uuid()).max(200).optional(),
    kinds: z.array(z.enum(ADMIN_ACTIVITY_KINDS)).max(4).optional(),
  })
  .refine(
    (value) =>
      value.all === true ||
      (value.ids !== undefined && value.ids.length > 0) ||
      (value.kinds !== undefined && value.kinds.length > 0),
    { message: 'Provide all, ids, or kinds.' },
  );

export type MarkActivitiesReadDto = z.infer<typeof markActivitiesReadSchema>;
