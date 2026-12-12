import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Loader2,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Logo } from '@/components/Logo';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { useDebounce } from '@/hooks/useDebounce';
import { conversationApi } from '@/services/endpoints';
import type { ConversationSummary, Theme } from '@/types';
import { cn } from '@/utils/cn';

function groupByDate(items: ConversationSummary[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  const groups: { label: string; items: ConversationSummary[] }[] = [
    { label: 'Today', items: [] },
    { label: 'Yesterday', items: [] },
    { label: 'Previous 7 days', items: [] },
    { label: 'Previous 30 days', items: [] },
    { label: 'Older', items: [] },
  ];
  for (const c of items) {
    const t = new Date(c.updatedAt).getTime();
    const g = t >= startOfToday ? 0 : t >= startOfToday - day ? 1 : t >= startOfToday - 7 * day ? 2 : t >= startOfToday - 30 * day ? 3 : 4;
    groups[g].items.push(c);
  }
  return groups.filter((g) => g.items.length);
}

const themeIcons: Record<Theme, typeof Sun> = { LIGHT: Sun, DARK: Moon, SYSTEM: Monitor };
const nextTheme: Record<Theme, Theme> = { LIGHT: 'DARK', DARK: 'SYSTEM', SYSTEM: 'LIGHT' };

interface Props {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({ collapsed, onToggleCollapsed, mobileOpen, onCloseMobile }: Props) {
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const { id: activeId } = useParams();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 300);
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);

  const list = useInfiniteQuery({
    queryKey: ['conversations', debounced],
    queryFn: ({ pageParam }) => conversationApi.list({ search: debounced, cursor: pageParam, limit: 20 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const groups = useMemo(() => groupByDate(items), [items]);

  // Lazy-load more conversations when the end of the list scrolls into view.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
    });
    io.observe(el);
    return () => io.disconnect();
  }, [list]);

  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => conversationApi.rename(id, title),
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      void qc.invalidateQueries({ queryKey: ['conversation', v.id] });
      setRenaming(null);
      toast.success('Conversation renamed.');
    },
    onError: (e) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: (id: string) => conversationApi.remove(id),
    onSuccess: (_d, id) => {
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      qc.removeQueries({ queryKey: ['conversation', id] });
      setDeleting(null);
      toast.success('Conversation deleted.');
      if (id === activeId) navigate('/chat');
    },
    onError: (e) => toast.error(e.message),
  });

  const ThemeIcon = themeIcons[theme];
  const initials = (user?.fullName ?? '?')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const content = (isMobile: boolean) => {
    const mini = collapsed && !isMobile;
    return (
      <div className="flex h-full flex-col">
        <div className={cn('flex h-14 items-center gap-2 px-3', mini && 'justify-center px-2')}>
          <Link to="/chat" onClick={onCloseMobile} className="min-w-0">
            <Logo collapsed={mini} />
          </Link>
          {isMobile ? (
            <Button variant="ghost" size="icon" className="ml-auto" onClick={onCloseMobile} aria-label="Close sidebar">
              <X />
            </Button>
          ) : (
            !mini && (
              <Button variant="ghost" size="icon" className="ml-auto text-muted-foreground" onClick={onToggleCollapsed} aria-label="Collapse sidebar">
                <PanelLeftClose />
              </Button>
            )
          )}
        </div>

        <div className={cn('space-y-2 px-3 pb-2', mini && 'px-2')}>
          {mini && (
            <Button variant="ghost" size="icon" className="w-full text-muted-foreground" onClick={onToggleCollapsed} aria-label="Expand sidebar">
              <PanelLeftOpen />
            </Button>
          )}
          <Button
            variant="brand"
            className={cn('w-full justify-start', mini && 'justify-center px-0')}
            onClick={() => {
              navigate('/chat');
              onCloseMobile();
            }}
            title="New chat"
          >
            <Plus /> {!mini && 'New chat'}
          </Button>
          {!mini && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search chats…"
                className="h-9 bg-background/60 pl-9"
                aria-label="Search conversations"
              />
            </div>
          )}
        </div>

        <nav className={cn('scrollbar-thin flex-1 overflow-y-auto px-2 pb-2', mini && 'hidden')} aria-label="Conversation history">
          {list.isLoading && (
            <div className="flex justify-center py-6">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          )}
          {list.isError && <p className="px-3 py-4 text-sm text-destructive">Could not load conversations.</p>}
          {!list.isLoading && items.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {debounced ? 'No conversations match your search.' : 'No conversations yet. Start one!'}
            </p>
          )}
          {groups.map((g) => (
            <div key={g.label} className="mb-3">
              <p className="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">{g.label}</p>
              {g.items.map((c) => (
                <div key={c.id} className="group relative">
                  <NavLink
                    to={`/chat/${c.id}`}
                    onClick={onCloseMobile}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2 rounded-lg px-3 py-2 pr-9 text-sm transition-colors hover:bg-accent',
                        isActive && 'bg-accent font-medium',
                      )
                    }
                    title={c.title}
                  >
                    <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{c.title}</span>
                  </NavLink>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground opacity-100 hover:bg-background hover:text-foreground data-[state=open]:opacity-100 md:opacity-0 md:group-hover:opacity-100"
                        aria-label={`Options for ${c.title}`}
                      >
                        <MoreHorizontal className="size-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => {
                          setRenameValue(c.title);
                          setRenaming(c);
                        }}
                      >
                        <Pencil /> Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem destructive onSelect={() => setDeleting(c)}>
                        <Trash2 /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ))}
            </div>
          ))}
          <div ref={sentinel} className="h-4" />
          {list.isFetchingNextPage && <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />}
        </nav>
        {mini && <div className="flex-1" />}

        <div className={cn('border-t p-2', mini && 'flex flex-col items-center gap-1')}>
          <Button
            variant="ghost"
            className={cn('w-full justify-start text-muted-foreground', mini && 'size-9 justify-center p-0')}
            onClick={() => setTheme(nextTheme[theme])}
            title={`Theme: ${theme.toLowerCase()} (click to change)`}
          >
            <ThemeIcon /> {!mini && <span className="capitalize">{theme.toLowerCase()} theme</span>}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={cn('flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-accent', mini && 'justify-center')}
                aria-label="Profile menu"
              >
                <span className="brand-gradient flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white">
                  {initials}
                </span>
                {!mini && (
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{user?.fullName}</span>
                    <span className="block truncate text-xs text-muted-foreground">{user?.email}</span>
                  </span>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" className="w-56">
              <DropdownMenuItem
                onSelect={() => {
                  navigate('/settings');
                  onCloseMobile();
                }}
              >
                <Settings /> Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                destructive
                onSelect={async () => {
                  await logout();
                  navigate('/login');
                  toast.success('You have been logged out.');
                }}
              >
                <LogOut /> Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    );
  };

  return (
    <>
      <aside
        className={cn(
          'hidden shrink-0 border-r bg-sidebar transition-[width] duration-200 md:block',
          collapsed ? 'w-[68px]' : 'w-72',
        )}
      >
        {content(false)}
      </aside>

      {/* Mobile drawer */}
      <div className={cn('fixed inset-0 z-40 md:hidden', mobileOpen ? 'pointer-events-auto' : 'pointer-events-none')}>
        <div
          className={cn('absolute inset-0 bg-black/40 transition-opacity', mobileOpen ? 'opacity-100' : 'opacity-0')}
          onClick={onCloseMobile}
        />
        <aside
          className={cn(
            'absolute inset-y-0 left-0 w-[85%] max-w-xs border-r bg-sidebar shadow-xl transition-transform',
            mobileOpen ? 'translate-x-0' : '-translate-x-full',
          )}
        >
          {content(true)}
        </aside>
      </div>

      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (renaming && renameValue.trim()) rename.mutate({ id: renaming.id, title: renameValue.trim() });
            }}
          >
            <DialogHeader>
              <DialogTitle>Rename conversation</DialogTitle>
            </DialogHeader>
            <Input value={renameValue} onChange={(e) => setRenameValue(e.target.value)} maxLength={120} autoFocus aria-label="Conversation title" />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={rename.isPending} disabled={!renameValue.trim()}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete conversation?</DialogTitle>
            <DialogDescription>
              “{deleting?.title}” and its messages and images will be permanently deleted. This can’t be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
