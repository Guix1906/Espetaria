/**
 * Quem pode receber e encerrar a conta de uma mesa (pedido do dono, 11/12/2026):
 * a mesa só fecha no caixa. O garçom pede e imprime a conta, mas não encerra.
 * O banco aplica a mesma regra (00076: close_tab_with_payment sem GARCOM).
 */
export const TAB_CLOSING_ROLES = ['MASTER', 'GERENTE', 'CAIXA'] as const;

export function canCloseTabs(role: string | null | undefined): boolean {
  return !!role && (TAB_CLOSING_ROLES as readonly string[]).includes(role);
}
