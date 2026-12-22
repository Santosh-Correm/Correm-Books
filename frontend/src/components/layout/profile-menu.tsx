import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { useTheme, type ThemeChoice } from '@/app/providers/theme';
import { usePreferences } from '@/app/providers/preferences';
import { notify } from '@/components/feedback/toast';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ChevronUp } from 'lucide-react';
import { DarkIcon, HelpIcon, LightIcon, SettingsIcon, SignOutIcon } from '@/constants/icons';
import { SettingsHub } from '@/modules/settings/components/settings-hub';
import { cn } from '@/utils/cn';
import { ROLE_LABELS } from '@/utils/permissions';
import { useTour } from './tour/tour';
import { UserAvatar } from './user-avatar';

/** Signs out in the backend, then follows its redirect (suite sign-out). */
export function useSignOut() {
  return useMutation({
    mutationFn: () => unwrap(api.POST('/api/auth/logout')),
    onSuccess: (d) => { window.location.assign(d.redirectTo); },
    onError: (err) => { notify.error(err, 'Could not sign out'); },
  });
}

/**
 * Account menu in the suite layout, as in Correm HRMS: name and email, Settings (the
 * settings sections in a popup over a blurred background), Help & Tutorial (the guided tour), a one-click
 * Light mode / Dark mode switch, and Log out. Opened from the bottom of the sidebar
 * (expanded footer or collapsed rail) and of the phone drawer. "System" stays available
 * under My preferences.
 */
export function ProfileMenu({ variant }: { variant: 'footer' | 'rail' }) {
  const { me } = useSession();
  const signOut = useSignOut();
  const { resolved, setTheme } = useTheme();
  const prefs = usePreferences();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const tour = useTour();

  const next: ThemeChoice = resolved === 'dark' ? 'light' : 'dark';
  const switchTheme = () => {
    setTheme(next);
    prefs.save({ theme: next });
  };

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          className={cn(
            // Checklist 6 "Account card": min 44px, 8px padding, surface-2 on hover and while open.
            'flex min-h-11 w-full items-center gap-3 rounded-md text-left transition-colors duration-150 hover:bg-surface-hover data-[state=open]:bg-surface-hover',
            variant === 'footer' && 'p-2',
            variant === 'rail' && 'w-auto justify-center p-1.5',
          )}
          aria-label={variant === 'footer' ? undefined : `Account menu for ${me.user.name}`}
        >
          <UserAvatar name={me.user.name} />
          {variant === 'footer' && (
            <>
              <span className="min-w-0 flex-1">
                <span className="sr-only">Account menu: </span>
                <span className="block truncate text-sm font-semibold text-foreground">{me.user.name}</span>
                <span className="line-clamp-2 text-[11px] leading-[1.375] [overflow-wrap:anywhere] text-muted-foreground" title={me.user.email}>
                  {me.user.email}
                </span>
              </span>
              <ChevronUp className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-150', !menuOpen && 'rotate-180')} aria-hidden="true" />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side={variant === 'rail' ? 'right' : 'top'} className="w-64 min-w-64 [&_[role=menuitem]]:min-h-11">
          <div className="flex items-center gap-3 p-2.5">
            <UserAvatar name={me.user.name} className="size-10 text-sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{me.user.name}</p>
              <p className="line-clamp-2 text-xs [overflow-wrap:anywhere] text-muted-foreground" title={me.user.email}>{me.user.email}</p>
              <p className="truncate text-xs text-muted-foreground">
                {ROLE_LABELS[me.role] ?? me.role} · {me.organisation.name}
              </p>
            </div>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => { setSettingsOpen(true); }}>
            <SettingsIcon aria-hidden="true" /> Settings
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { tour.start(); }}>
            <HelpIcon aria-hidden="true" /> Help &amp; Tutorial
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={switchTheme}>
            {next === 'light' ? <LightIcon aria-hidden="true" /> : <DarkIcon aria-hidden="true" />}
            {next === 'light' ? 'Light mode' : 'Dark mode'}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive disabled={signOut.isPending} onSelect={() => { signOut.mutate(); }} className="group/logout">
            <span className="flex size-7 items-center justify-center rounded-sm bg-danger-soft transition-colors duration-150 group-data-highlighted/logout:bg-danger-strong/20" aria-hidden="true">
              <SignOutIcon />
            </span>
            Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent title="Settings" description="How CORREM BOOKS works for your organisation, and your own preferences." size="xl" className="sm:h-[min(640px,85dvh)]">
          <SettingsHub variant="popup" onNavigate={() => { setSettingsOpen(false); }} />
        </DialogContent>
      </Dialog>
    </>
  );
}
