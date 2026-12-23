import { AlertCircle, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logger } from '../../lib/logger';
import { hardReloadPage, isChunkLoadError, reloadForNewVersion } from '../../lib/lazyWithReload';

interface Props {
  children: ReactNode;
  /** Nome da área (aparece no registro de erros). */
  area?: string;
  /** Mostra a versão compacta (dentro de uma tela) em vez da página inteira. */
  inline?: boolean;
}

interface State { error: Error | null }

/**
 * Se uma tela quebrar por um erro inesperado, mostra um aviso com botão para
 * tentar de novo, em vez de deixar o sistema inteiro em branco.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Versão antiga aberta depois de uma publicação: recarrega sozinho uma vez
    if (isChunkLoadError(error)) {
      if (reloadForNewVersion()) return;
      // A versão nova ainda está chegando ao servidor: tenta de novo sozinho, sem depender do botão
      if (navigator.onLine) window.setTimeout(() => void hardReloadPage(), 15_000);
    }
    logger.error({ context: 'ErrorBoundary', message: `Erro na tela ${this.props.area ?? 'principal'}`, error, data: { stack: info.componentStack } });
  }

  private retry = () => {
    // React.lazy() mantém a Promise rejeitada em cache; em erro de chunk, só recarregando limpa o módulo.
    if (this.state.error && isChunkLoadError(this.state.error)) {
      void hardReloadPage();
      return;
    }
    this.setState({ error: null });
  };

  private reloadClean = () => {
    void hardReloadPage();
  };

  render() {
    if (!this.state.error) return this.props.children;
    const isChunk = isChunkLoadError(this.state.error);
    const box = (
      <div className="surface-card p-4 sm:p-5 mx-auto max-w-md space-y-3 text-center" role="alert">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-sm bg-rose-50 text-rose-700"><AlertCircle className="h-6 w-6" aria-hidden="true" /></span>
        <h2 className="text-lg font-bold text-ink">{isChunk ? 'Nova atualização disponível' : 'Esta tela teve um problema'}</h2>
        <p className="text-sm text-ink-muted">
          {isChunk
            ? 'O sistema foi atualizado enquanto esta aba estava aberta. Nenhum dado foi perdido. Ele abre sozinho em alguns segundos, ou toque em Atualizar agora.'
            : 'Nenhum dado foi perdido. Tente abrir de novo. Se continuar, recarregue a página.'}
        </p>
        <p className="break-words font-mono text-[13px] text-ink-muted">Detalhe: {this.state.error.message.slice(0, 160)}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn-primary" onClick={this.retry}><RotateCcw className="h-4 w-4" aria-hidden="true" />{isChunk ? 'Atualizar agora' : 'Tentar de novo'}</button>
          <button type="button" className="btn-secondary" onClick={this.reloadClean}>Recarregar página</button>
        </div>
      </div>
    );
    return this.props.inline ? <div className="p-6">{box}</div> : <div className="flex min-h-screen items-center justify-center bg-canvas p-4">{box}</div>;
  }
}
