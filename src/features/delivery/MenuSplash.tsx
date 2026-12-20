import { BRAND } from '../../lib/brand';
import { BrandLoader } from '../../components/ui/BrandLoader';
/** Abertura do cardápio: já com a cara final, enquanto os dados chegam. */
export function MenuSplash() {
  if (BRAND.id === 'pontox') {
    return <BrandLoader fullScreen dark size={112} label="Carregando cardápio..." />;
  }
  return (
    <div role="status" aria-label="Carregando cardápio" style={{ minHeight: '100vh', background: '#17120f', display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: 60 }}>
      {BRAND.wideLogo ? (
        <img src={BRAND.wideLogo} alt={BRAND.name} style={{ width: 148, height: 148, maxWidth: '80vw', objectFit: 'contain' }} />
      ) : (
        <img src={BRAND.logo} alt="" width={128} height={128} style={{ borderRadius: '50%', border: '2px solid #e8b64a' }} />
      )}
    </div>
  );
}
