import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { NotificationsIcon } from '@/constants/icons';

/**
 * The backend has no notifications API yet (FRONTEND_BACKEND_API_GAPS.md, G-01),
 * so the bell never shows an invented count; it explains the situation instead.
 */
export function NotificationsPanel() {
  return (
    <Popover>
      <PopoverTrigger className="flex size-9 items-center justify-center rounded-md text-foreground-secondary hover:bg-surface-hover hover:text-foreground" aria-label="Notifications">
        <NotificationsIcon className="size-5" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0" ariaLabel="Notifications">
        <div className="border-b border-border px-4 py-3">
          <p className="text-sm font-semibold text-foreground">Notifications</p>
        </div>
        <div className="px-4 py-6 text-center">
          <p className="text-sm font-medium text-foreground">No notifications</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            In-app notifications are not available in this version. Due invoices and bills are listed on the dashboard.
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
