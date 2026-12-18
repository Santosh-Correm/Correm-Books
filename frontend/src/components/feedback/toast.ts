import { toast } from 'sonner';
import { errorMessage } from '@/api/errors';

/** Consistent success and failure messages for every action. */
export const notify = {
  success: (message: string, description?: string) => toast.success(message, description ? { description } : undefined),
  error: (err: unknown, fallbackTitle = 'That did not work') => toast.error(fallbackTitle, { description: errorMessage(err) }),
  info: (message: string) => toast.info(message),
};
