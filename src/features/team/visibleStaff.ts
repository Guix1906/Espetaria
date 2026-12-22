import type { StaffMember } from '../../lib/staffApi';

/** Perfil inativo e sem login: excluído, mantido no banco só pelo histórico de pedidos e pagamentos. */
export const isRemovedStaff = (m: Pick<StaffMember, 'is_active' | 'has_login'>) => !m.is_active && m.has_login === false;

/**
 * Lista da Equipe sem os excluídos. Enquanto o login ainda não foi conferido (`loading`),
 * inativo também espera, para o excluído não aparecer e sumir em seguida.
 */
export const withoutRemoved = <T extends Pick<StaffMember, 'is_active' | 'has_login'>>(staff: T[], loading: boolean): T[] =>
  staff.filter((m) => !isRemovedStaff(m) && !(loading && !m.is_active && m.has_login === undefined));
