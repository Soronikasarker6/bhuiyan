import type { ID, Role } from '@/types'
import { http } from './httpClient'
import { mapEntities, mapEntity } from './mappers'

export interface RoleInput {
  name: string
  permissions: string[]
}

/** '' = Industry's roles (/roles); '/traders' = Bhuiyan Traders' Roles tab (/traders/roles). */
function makeRoleService(base: '' | '/traders') {
  return {
  async list(): Promise<Role[]> {
    return mapEntities<Role>(await http.get(`${base}/roles`))
  },
  async create(data: RoleInput): Promise<Role> {
    return mapEntity<Role>(await http.post(`${base}/roles`, data))
  },
  async update(id: ID, data: RoleInput): Promise<Role> {
    return mapEntity<Role>(await http.put(`${base}/roles/${id}`, data))
  },
  async remove(id: ID): Promise<void> {
    await http.delete(`${base}/roles/${id}`)
  },
  /** The fixed permission-name list, for the checklist — same names as `src/constants/permissions.ts`. */
  async listPermissions(): Promise<string[]> {
    return http.get<string[]>('/permissions')
  },
  }
}

export const roleService = makeRoleService('')
export const tradersRoleService = makeRoleService('/traders')
