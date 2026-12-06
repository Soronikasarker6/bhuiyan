import { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { PageSkeleton } from '@/components/PageSkeleton'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/misc'
import { PERMISSION_GROUPS } from '@/constants/permissions'
import { RoleForm } from '@/features/roles/RoleForm'
import { RoleTable } from '@/features/roles/RoleTable'
import { tradersRoleService, type RoleInput } from '@/services/api/roleService'
import type { Role } from '@/types'

/** Only Bhuiyan Traders' permission groups, labelled without the "Traders — " prefix. */
const TRADERS_GROUPS = PERMISSION_GROUPS.filter((g) => g.label.startsWith('Traders')).map((g) => ({
  ...g,
  label: g.label.replace(/^Traders\s*—\s*/, ''),
}))
const isTradersPermission = (p: string) => p.startsWith('TRADERS_')
const isShared = (r: Role) => r.business !== 'traders'

/**
 * Traders Settings → Roles — the same flow as Bhuiyan Industry's Roles tab
 * (role list, add/edit with a permission checklist per section), for Traders'
 * permissions only. The shared Admin/Manager/Staff roles can have their
 * Traders permissions changed here (their Industry permissions are kept);
 * roles added here are Traders-only and never appear in Industry.
 */
export function TradersRolesPanel({ canEdit }: { canEdit: boolean }) {
  const [roles, setRoles] = useState<Role[] | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Role | null>(null)

  const load = useCallback(() => {
    tradersRoleService
      .list()
      .then(setRoles)
      .catch((error) => toast.error('Could not load roles', { description: error instanceof Error ? error.message : undefined }))
  }, [])

  useEffect(load, [load])

  const submit = async (values: RoleInput) => {
    const input = { ...values, permissions: values.permissions.filter(isTradersPermission) }
    try {
      if (editing) {
        await tradersRoleService.update(editing.id, input)
        toast.success('Role updated')
      } else {
        await tradersRoleService.create(input)
        toast.success('Role added')
      }
      load()
    } catch (error) {
      toast.error(editing ? 'Could not update role' : 'Could not add role', { description: error instanceof Error ? error.message : undefined })
    }
  }

  const remove = async (role: Role) => {
    try {
      await tradersRoleService.remove(role.id)
      toast.success(`${role.name} removed`)
      load()
    } catch (error) {
      toast.error('Could not remove role', { description: error instanceof Error ? error.message : undefined })
    }
  }

  if (roles === null) return <PageSkeleton />

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button onClick={() => { setEditing(null); setFormOpen(true) }}>
            <Plus />
            Add role
          </Button>
        </div>
      )}

      <RoleTable
        roles={roles}
        canEdit={canEdit}
        countPermission={isTradersPermission}
        canDelete={(r) => !isShared(r)}
        badge={(r) => (isShared(r) ? <Badge variant="outline" className="font-normal">Shared with Industry</Badge> : null)}
        onEdit={(role) => { setEditing(role); setFormOpen(true) }}
        onDelete={remove}
      />

      <RoleForm
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing ? { ...editing, permissions: editing.permissions.filter(isTradersPermission) } : null}
        onSubmit={submit}
        groups={TRADERS_GROUPS}
        nameLocked={Boolean(editing && isShared(editing))}
        note={editing && isShared(editing) ? 'Shared role: only its Bhuiyan Traders permissions are changed here. Rename it in Bhuiyan Industry.' : undefined}
      />
    </div>
  )
}
