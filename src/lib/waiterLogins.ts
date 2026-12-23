export interface WaiterLogin { name: string; login: string }

/** Opção de quem é da gerência e usa o mesmo e-mail dos garçons. */
export const MANAGER_OPTION = 'Dono ou gerente';

/**
 * Nomes para escolher na entrada do garçom quando o e-mail é compartilhado.
 * Vazio = o e-mail digitado já é o login de uma pessoa só: entra direto, sem escolher.
 * Se o e-mail puro não é de nenhum garçom (é do dono), ele aparece como última opção:
 * sem isso, com um único garçom cadastrado, a tela tentava entrar na conta do dono.
 */
export function waiterChoices(typedEmail: string, logins: WaiterLogin[]): WaiterLogin[] {
  const typed = typedEmail.trim().toLowerCase();
  if (!logins.length) return [];
  const typedIsWaiter = logins.some((l) => l.login.toLowerCase() === typed);
  if (typedIsWaiter) return logins.length > 1 ? logins : [];
  return [...logins, { name: MANAGER_OPTION, login: typed }];
}
