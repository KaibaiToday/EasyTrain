export const ROLES = ['admin', 'maintainer', 'learner'] as const;
export type RoleName = (typeof ROLES)[number];

export const ROLE_LABELS: Record<RoleName, string> = {
  admin: '管理员',
  maintainer: '维护者',
  learner: '练习者',
};

export function isMaintainerOrAbove(role: string | null | undefined): role is 'admin' | 'maintainer' {
  return role === 'admin' || role === 'maintainer';
}

export function roleLabel(role: string | null | undefined): string {
  return role && role in ROLE_LABELS ? ROLE_LABELS[role as RoleName] : (role ?? '');
}
