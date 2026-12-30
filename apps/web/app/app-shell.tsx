"use client";

import type { CurrentUser, Project, Workspace } from "@repo/contracts";
import {
  ChevronsUpDown,
  LoaderCircle,
  Menu,
  Moon,
  PanelLeft,
  Search,
  Sun,
} from "lucide-react";
import Image from "next/image";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Brand } from "./brand";
import { WorkspacePicker } from "./dashboard/projects";
import { SignOut } from "./google-sign-in";
import { destinations, type Destination, type Navigation } from "./navigation";
import { RememberWebsite } from "./remember-website";
import { WebsiteSwitcher } from "./website-switcher";
import s from "./shell.module.css";

type Props = Navigation & {
  user: CurrentUser;
  choices: Project[];
  workspaces: Workspace[];
  children: ReactNode;
};
type Panel = "Search" | "Account";

function subscribeLayout(update: () => void) {
  window.addEventListener("storage", update);
  return () => window.removeEventListener("storage", update);
}

function savedLayout() {
  try {
    return sessionStorage.getItem("neatseo:compact") === "true";
  } catch {
    return false;
  }
}

function Progress() {
  const { pending } = useLinkStatus();
  return pending ? (
    <LoaderCircle
      role="status"
      aria-label="Opening page"
      className="ml-auto motion-safe:animate-spin"
    />
  ) : null;
}

function NavLink({
  item,
  active,
  close,
  first,
}: {
  item: Destination;
  active?: Destination;
  close: () => void;
  first?: React.RefObject<HTMLAnchorElement | null>;
}) {
  return (
    <Link
      ref={first}
      prefetch={false}
      title={item.name}
      onNavigate={close}
      href={item.href}
      aria-current={item === active ? "page" : undefined}
      className={buttonVariants({
        variant: "ghost",
        className:
          "h-9 w-full min-w-0 justify-start gap-2.5 rounded-lg px-2.5 text-[13.5px] font-[480] text-sidebar-foreground hover:bg-accent aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:text-sidebar-accent-foreground [&_svg]:size-[17px]",
      })}
    >
      <item.icon aria-hidden />
      <span className="truncate">{item.name}</span>
      <Progress />
    </Link>
  );
}

export function AppShell(props: Props) {
  const { workspace, project, user, choices, workspaces, children } = props;
  const path = usePathname();
  const router = useRouter();
  const [switching, change] = useTransition();
  const {
    primary,
    shortcuts,
    site,
    organization,
    account,
    active,
    settings,
    operations,
    search,
    switchingPath,
    overview,
    back,
    websites,
  } = destinations(props, path);
  const saved = useSyncExternalStore(subscribeLayout, savedLayout, () => false);
  const [compact, setCompact] = useState<boolean | undefined>();
  const [mobile, setMobile] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [query, setQuery] = useState("");
  const first = useRef<HTMLAnchorElement>(null);
  const term = query.trim().toLowerCase();
  const results = search.filter((item) =>
    [item.name, item.keywords].some((text) =>
      text?.toLowerCase().includes(term),
    ),
  );
  function close() {
    setMobile(false);
    setPanel(null);
  }
  function open(value: Panel) {
    setMobile(false);
    setQuery("");
    setPanel(value);
  }
  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k"
      )
        return;
      event.preventDefault();
      if (
        event.repeat ||
        document.querySelector('[role="dialog"], [role="alertdialog"]')
      )
        return;
      open("Search");
    }
    const desktop = window.matchMedia("(min-width: 801px)");
    const dismiss = () => setMobile(false);
    desktop.addEventListener("change", dismiss);
    window.addEventListener("keydown", keyboard);
    return () => {
      desktop.removeEventListener("change", dismiss);
      window.removeEventListener("keydown", keyboard);
    };
  }, []);
  const links = (items: Destination[], selected = active) =>
    items.map((item) => (
      <NavLink item={item} key={item.href} active={selected} close={close} />
    ));
  const picker = (
    <WorkspacePicker
      key={workspace.id}
      active={workspace}
      workspaces={workspaces}
    />
  );
  const context = project ? (
    <WebsiteSwitcher
      workspace={workspace}
      project={project}
      choices={choices}
      path={switchingPath}
      pending={switching}
      navigate={(href) => {
        close();
        change(() => router.push(href));
      }}
      close={close}
    />
  ) : (
    picker
  );
  const home = project ? overview.href : websites.href;
  const preferences = (
    <nav aria-label="Settings" className={s.links}>
      {project && (
        <>
          <NavLink item={back} close={close} />
          <p>Website</p>
          {links(site)}
        </>
      )}
      <p>Workspace</p>
      {links(organization)}
    </nav>
  );
  const navigation = (
    <nav aria-label="Primary" className={s.primary}>
      {links(primary)}
    </nav>
  );
  const accountButton = (
    <Button
      variant="ghost"
      aria-label="Account menu"
      title={user.name || user.email}
      className={s.account}
      onClick={() => open("Account")}
    >
      <span className={s.avatar}>{Array.from(user.name || user.email)[0]}</span>
      <span className="grid min-w-0 flex-1 gap-0.5 text-left">
        <span className="truncate">{user.name || user.email}</span>
        <span className="truncate text-xs font-normal text-muted-foreground">
          {workspace.name}
        </span>
      </span>
      <ChevronsUpDown aria-hidden />
    </Button>
  );
  const find = (
    <Button
      variant="ghost"
      aria-label="Search pages"
      title="Search pages (⌘ K or Ctrl K)"
      className={s.find}
      onClick={() => open("Search")}
    >
      <Search aria-hidden />
      <span>Search</span>
      <kbd>⌘ K</kbd>
    </Button>
  );
  const menu =
    settings || !project ? (
      preferences
    ) : (
      <>
        {navigation}
        <nav aria-label="Shortcuts" className={s.links}>
          <p>Shortcuts</p>
          {links(shortcuts)}
        </nav>
      </>
    );
  const minimal = (compact ?? saved) && !!project;
  return (
    <div className={s.shell} data-compact={minimal || undefined}>
      <a href="#workspace-main" className={s.skip}>
        Skip to content
      </a>
      {project && (
        <RememberWebsite
          userId={user.id}
          workspaceId={workspace.id}
          projectId={project.id}
        />
      )}
      {switching && (
        <div
          role="progressbar"
          aria-label="Switching website"
          className="fixed inset-x-0 top-0 z-50 h-0.5 bg-muted"
        >
          <div className={s.progress} />
        </div>
      )}
      <aside className={s.rail}>
        <div className={s.identity}>
          <Link href={home} aria-label="Neatseo home" prefetch={false}>
            <Brand />
          </Link>
          {project && (
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => {
                setCompact(!minimal);
                try {
                  sessionStorage.setItem("neatseo:compact", String(!minimal));
                } catch {
                  return;
                }
              }}
              title={minimal ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={minimal ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!minimal}
            >
              <PanelLeft />
            </Button>
          )}
        </div>
        <div className={s.context}>{context}</div>
        {find}
        <div className={s.scroll}>{menu}</div>
        <div className={s.foot}>{accountButton}</div>
      </aside>
      <header className={s.header}>
        <div className="flex min-w-0 items-center gap-2 min-[801px]:hidden">
          <Sheet open={mobile} onOpenChange={setMobile}>
            <SheetTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Open navigation"
                />
              }
            >
              <Menu />
            </SheetTrigger>
            <SheetContent
              side="left"
              className="gap-0 overflow-y-auto bg-sidebar p-0 data-[side=left]:w-[min(88vw,18rem)]"
            >
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <Link
                href={home}
                prefetch={false}
                onNavigate={close}
                className="px-5 py-4"
              >
                <Brand />
              </Link>
              <div className="min-w-0 px-3 pb-3">{context}</div>
              <Separator />
              {menu}
            </SheetContent>
          </Sheet>
          <Link href={home} prefetch={false} aria-label="Neatseo home">
            <Image src="/icon.svg" width={24} height={24} alt="" unoptimized />
          </Link>
          <span className="truncate pl-1 text-sm font-medium">
            {project?.company || project?.name || workspace.name}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {find}
          {accountButton}
        </div>
      </header>
      <main id="workspace-main" className={s.content} aria-busy={switching}>
        {children}
      </main>
      <DetailSheet
        open={!!panel}
        onOpenChange={(value) => {
          if (!value) setPanel(null);
        }}
      >
        <DetailContent
          className="data-[side=right]:sm:max-w-md"
          initialFocus={panel === "Account" ? false : undefined}
        >
          <DetailHeader>
            <SheetTitle>{panel}</SheetTitle>
          </DetailHeader>
          <DetailBody className="gap-3">
            {panel === "Account" ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <strong>{user.name}</strong>
                    <p className="truncate text-muted-foreground">
                      {user.email}
                    </p>
                  </div>
                  <SignOut />
                </div>
                <Separator />
                <p className="text-sm text-muted-foreground">
                  Workspace · {workspace.role}
                </p>
                {picker}
                <Button
                  variant="outline"
                  onClick={() => {
                    const dark =
                      document.documentElement.classList.toggle("dark");
                    try {
                      localStorage.setItem(
                        "neatseo:theme",
                        dark ? "dark" : "light",
                      );
                    } catch {
                      return;
                    }
                  }}
                >
                  <Moon className="dark:hidden" />
                  <span className="dark:hidden">Use dark theme</span>
                  <Sun className="hidden dark:block" />
                  <span className="hidden dark:inline">Use light theme</span>
                </Button>
                <NavLink item={account} close={close} />
                <NavLink item={websites} close={close} />
                {operations && <NavLink item={operations} close={close} />}
              </>
            ) : (
              <>
                <Input
                  aria-label="Search pages"
                  placeholder="Find a page or setting…"
                  value={query}
                  onChange={(e) => setQuery(e.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing)
                      first.current?.click();
                  }}
                  autoFocus
                />
                <div className="grid gap-1">
                  {results.map((item, index) => (
                    <NavLink
                      key={item.name}
                      item={item}
                      first={index === 0 ? first : undefined}
                      close={close}
                    />
                  ))}
                  {!results.length && (
                    <p className="py-2 text-muted-foreground">
                      No matching pages
                    </p>
                  )}
                </div>
              </>
            )}
          </DetailBody>
        </DetailContent>
      </DetailSheet>
    </div>
  );
}
