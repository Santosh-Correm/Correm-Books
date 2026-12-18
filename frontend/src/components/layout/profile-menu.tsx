import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { api, unwrap } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { useTheme, type ThemeChoice } from '@/app/providers/theme';
import { usePreferences } from '@/app/providers/preferences';
import { notify } from '@/components/feedback/toast';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CheckIcon, ChevronsUpDown, DarkIcon, LightIcon, OrganisationIcon, SecurityIcon, SettingsIcon, SignOutIcon, SystemIcon } from '@/constants/icons';
import { cn } from '@/utils/cn';
import { ROLE_LABELS } from '@/utils/permissions';
import { UserAvatar } from './user-avatar';

/** Signs out in the backend, then follows its redirect (suite sign-out). */
export function useSignOut() {
  return useMutation({
    mutationFn: () => unwrap(api.POST('/api/auth/logout')),
    onSuccess: (d) => { window.location.assign(d.redirectTo); },
    onError: (err) => { notify.error(err, 'Could not sign out'); },
  });
}

const THEMES: { value: ThemeChoice; label: string; icon: typeof LightIcon }[] = [
  { value: 'light', label: 'Light', icon: LightIcon },
  { value: 'dark', label: 'Dark', icon: DarkIcon },
  { value: 'system', label: 'System', icon: SystemIcon },
];

/** Profile menu: opened from the bottom of the sidebar (expanded footer or collapsed rail) and of the phone drawer. */
export function ProfileMenu({ variant }: { variant: 'footer' | 'rail' }) {
  const { me, can } = useSession();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const { theme, setTheme } = useTheme();
  const prefs = usePreferences();

  const chooseTheme = (t: ThemeChoice) => {
    setTheme(t);
    prefs.save({ theme: t });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'flex w-full items-center gap-3 rounded-md text-left hover:bg-surface-hover',
          variant === 'footer' && 'p-2',
          variant === 'rail' && 'w-auto justify-center p-1',
        )}
        aria-label={variant === 'footer' ? undefined : `Account menu for ${me.user.name}`}
      >
        <UserAvatar name={me.user.name} />
        {variant === 'footer' && (
          <>
            <span className="min-w-0 flex-1">
              <span className="sr-only">Account menu: </span>
              <span className="block truncate text-sm font-semibold text-foreground">{me.user.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{me.user.email}</span>
            </span>
            <ChevronsUpDown className="size-4 text-muted-foreground" aria-hidden="true" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side={variant === 'rail' ? 'right' : 'top'} className="w-64">
        <div className="px-2.5 py-2">
          <p className="truncate text-sm font-semibold text-foreground">{me.user.name}</p>
          <p className="truncate text-xs text-muted-foreground">{me.user.email}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {ROLE_LABELS[me.role] ?? me.role} · {me.organisation.name}
          </p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => { void navigate('/settings/preferences'); }}>
          <SettingsIcon aria-hidden="true" /> My preferences
        </DropdownMenuItem>
        {can('settings', 'view') && (
          <DropdownMenuItem onSelect={() => { void navigate('/settings/organisation'); }}>
            <OrganisationIcon aria-hidden="true" /> Organisation profile
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => { void navigate('/security'); }}>
          <SecurityIcon aria-hidden="true" /> Sessions and permissions
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        {THEMES.map((t) => (
          <DropdownMenuItem key={t.value} onSelect={() => { chooseTheme(t.value); }}>
            <t.icon aria-hidden="true" /> {t.label}
            {theme === t.value && <CheckIcon className="ml-auto" aria-label="selected" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={signOut.isPending} onSelect={() => { signOut.mutate(); }}>
          <SignOutIcon aria-hidden="true" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
