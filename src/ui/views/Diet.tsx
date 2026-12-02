import { MenusTab } from './parts';

export function Diet({ tab, setTab }: { tab: string; setTab: (t: string) => void }) {
  void tab; void setTab;
  return (
    <div className="page">
      <header className="page-head"><h1 className="page-title">식단</h1></header>
      <MenusTab />
    </div>
  );
}
