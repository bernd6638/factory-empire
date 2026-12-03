import {
  Activity,
  AudioLines,
  Coins,
  Gift,
  LayoutDashboard,
  PartyPopper,
  BarChart2,
  Briefcase,
  DatabaseBackup,
  HeartHandshake,
  Lightbulb,
  Rss,
  MousePointerClick,
  Sparkles,
  Vote,
  Mic,
  Puzzle,
  ScrollText,
  Send,
  Server,
  Settings,
  ShieldAlert,
  Ticket,
  TrendingUp,
  Users,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { AccessName, ModuleKey } from '../../lib/types';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  min: AccessName;
  module?: ModuleKey;
  /** Zusätzliche Suchbegriffe für die globale Suche */
  keywords?: string;
}

export interface NavGroup {
  id: string;
  title: string;
  items: NavItem[];
}

/** Zentrale Navigation – enthält nur Bereiche, die vollständig umgesetzt sind. */
export const NAV: NavGroup[] = [
  {
    id: 'overview',
    title: 'Overview',
    items: [
      { to: '', label: 'Control Center', icon: LayoutDashboard, min: 'VIEWER', keywords: 'start übersicht status warnungen' },
      { to: 'analytics', label: 'Live Analytics', icon: Activity, min: 'VIEWER', keywords: 'statistik diagramme wachstum dashboard' },
      { to: 'recap', label: 'Server-Rückblick', icon: PartyPopper, min: 'VIEWER', keywords: 'rückblick wrapped jahr monat statistik top' },
    ],
  },
  {
    id: 'server',
    title: 'Server Management',
    items: [
      { to: 'server', label: 'Server Control', icon: Server, min: 'VIEWER', keywords: 'kanäle rollen berechtigungen einstellungen' },
      { to: 'members', label: 'Mitglieder', icon: Users, min: 'VIEWER', keywords: 'nutzer profile inaktiv' },
      { to: 'moderation', label: 'Moderation', icon: ShieldAlert, min: 'MODERATOR', module: 'moderation', keywords: 'automod bann kick warn raid fälle' },
      { to: 'backups', label: 'Server-Backup', icon: DatabaseBackup, min: 'ADMIN', module: 'backup', keywords: 'backup sicherung wiederherstellen' },
      { to: 'logs', label: 'Logs', icon: ScrollText, min: 'MODERATOR', module: 'logging', keywords: 'protokoll verlauf' },
    ],
  },
  {
    id: 'community',
    title: 'Community',
    items: [
      { to: 'elections', label: 'RAD & Wahlen', icon: Vote, min: 'MODERATOR', module: 'elections', keywords: 'rad wahl abstimmung beschluss kandidat geheim' },
      { to: 'roles', label: 'Reaktionsrollen', icon: MousePointerClick, min: 'MODERATOR', module: 'reactionroles', keywords: 'rollen auswahl buttons self roles farben' },
      { to: 'community', label: 'Community-Tools', icon: Sparkles, min: 'MODERATOR', keywords: 'verifizierung captcha starboard sterne zählen counting statistik kanäle wochenbericht' },
      { to: 'suggestions', label: 'Vorschläge', icon: Lightbulb, min: 'MODERATOR', module: 'suggestions', keywords: 'ideen vorschlag feedback abstimmen' },
      { to: 'polls', label: 'Umfragen', icon: BarChart2, min: 'MODERATOR', module: 'polls', keywords: 'umfrage poll abstimmung frage' },
      { to: 'growth', label: 'Reputation & Einladungen', icon: HeartHandshake, min: 'VIEWER', keywords: 'rep danke einladungen invites tracker rangliste' },
      { to: 'giveaways', label: 'Giveaways', icon: Gift, min: 'MODERATOR', module: 'giveaways', keywords: 'gewinnspiel verlosung' },
      { to: 'leveling', label: 'Level & XP', icon: TrendingUp, min: 'VIEWER', module: 'leveling', keywords: 'rangliste xp belohnungen' },
      { to: 'economy', label: 'Economy', icon: Coins, min: 'VIEWER', module: 'economy', keywords: 'shop geld jobs firmen' },
    ],
  },
  {
    id: 'engage',
    title: 'Engagement & Automation',
    items: [
      { to: 'messages', label: 'Nachrichten', icon: Send, min: 'MODERATOR', keywords: 'embed senden ankündigung say' },
      { to: 'tickets', label: 'Tickets', icon: Ticket, min: 'MODERATOR', module: 'tickets', keywords: 'support anfragen' },
      { to: 'automations', label: 'Automation Builder', icon: Workflow, min: 'VIEWER', module: 'automation', keywords: 'regeln zeitplan willkommen erinnerungen umfrage' },
      { to: 'staff', label: 'Team-Manager', icon: Briefcase, min: 'MODERATOR', module: 'staff', keywords: 'team bewerbung schicht aufgaben staff' },
      { to: 'feeds', label: 'Social Feed', icon: Rss, min: 'MODERATOR', module: 'feeds', keywords: 'youtube reddit github rss benachrichtigung video' },
      { to: 'voiceai', label: 'KI-Sprach-Bot', icon: AudioLines, min: 'VIEWER', module: 'voiceai', keywords: 'ki ai sprechen talk stimme assistent' },
      { to: 'voice', label: 'Voice-Manager', icon: Mic, min: 'VIEWER', module: 'voice', keywords: 'sprachkanäle temporär' },
    ],
  },
  {
    id: 'system',
    title: 'System',
    items: [
      { to: 'plugins', label: 'Installed Modules', icon: Puzzle, min: 'VIEWER', keywords: 'plugins module aktivieren' },
      { to: 'settings', label: 'Einstellungen', icon: Settings, min: 'ADMIN', keywords: 'berechtigungen audit zugriff' },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV.flatMap((g) => g.items);
