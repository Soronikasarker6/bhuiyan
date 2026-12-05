import { createContext, useContext } from 'react'
import {
  navigation,
  navigationSegments,
  tradersNavigation,
  tradersNavigationSegments,
  type NavItem,
  type NavSegment,
} from '@/router/navigation'

/**
 * Which business's application frame is on screen.
 *
 * The same layout (sidebar + header) serves both, but each shows only its
 * own name and its own menu: Bhuiyan Industry's pages never list anything of
 * Bhuiyan Traders, and Traders' pages show only Traders' sections.
 */
export type ShellId = 'industry' | 'traders'

export interface Shell {
  id: ShellId
  title: string
  subtitle: string
  items: NavItem[]
  segments: NavSegment[]
  /** Sidebar sections open on arrival. */
  defaultOpenGroups: string[]
}

export const SHELLS: Record<ShellId, Shell> = {
  industry: {
    id: 'industry',
    title: 'BHUIYAN INDUSTRY',
    subtitle: 'Accounts & Production',
    items: navigation,
    segments: navigationSegments,
    defaultOpenGroups: [],
  },
  traders: {
    id: 'traders',
    title: 'BHUIYAN TRADERS',
    subtitle: 'Import & Export',
    items: tradersNavigation,
    segments: tradersNavigationSegments,
    defaultOpenGroups: ['Trading', 'Finance', 'Administration'],
  },
}

export const ShellContext = createContext<Shell>(SHELLS.industry)

export function useShell(): Shell {
  return useContext(ShellContext)
}
