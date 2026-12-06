
import {
  Send,
  LayoutDashboard,
  Folder,
  FileText,
  Layers,
  Code,
  Bug,
  ShieldCheck,
  BarChart3,
  Settings,
  ChevronRight,
  HelpCircle,
  Lock
} from 'lucide-react';

export type WorkspaceView = 'plans' | 'api' | 'history';

interface SidebarProps {
  view: WorkspaceView;
  onNavigate: (view: WorkspaceView) => void;
}

export function Sidebar({
  view,
  onNavigate
}: SidebarProps) {

  const items = [
    {
      label: 'Overview',
      Icon: LayoutDashboard
    },
    {
      label: 'Proyectos',
      Icon: Folder
    },
    {
      label: 'Requisitos',
      Icon: FileText
    },
    {
      label: 'Test Plans',
      Icon: Layers,
      target: 'plans' as const
    },
    {
      label: 'API Testing',
      Icon: Code,
      target: 'api' as const
    },
    {
      label: 'Reportes',
      Icon: BarChart3,
      target: 'history' as const
    },
    {
      label: 'Defectos',
      Icon: Bug
    },
    {
      label: 'Evidencias',
      Icon: ShieldCheck
    },
  ];

  return (
    <aside className="tp-sidebar">

      <div className="tp-brand">

        <div className="tp-brand-symbol">
          <Send size={28} />
        </div>

        <div className="tp-brand-text">
          <strong>
            TestPilot <b>AI</b>
          </strong>
          <small>
            QA Engineering Platform
          </small>
        </div>

      </div>

      <div className="tp-navigation-label">
        WORKSPACE
      </div>

      <nav aria-label="Navegacion principal">

        {items.map(({ label, Icon, target }) => {

          const active = target === view;

          return (
            <button
              type="button"
              key={label}
              className={[
                'tp-nav-item',
                active ? 'active' : '',
                !target ? 'unavailable' : ''
              ].join(' ')}
              disabled={!target}
              aria-current={
                active ? 'page' : undefined
              }
              title={
                !target
                  ? 'Modulo en desarrollo'
                  : label
              }
              onClick={() => {
                if (target) onNavigate(target);
              }}
            >

              <Icon size={19} />

              <span>{label}</span>

              {active && (
                <ChevronRight size={16} />
              )}

            </button>
          );
        })}

      </nav>

      <div className="tp-navigation-label">
        SYSTEM
      </div>

      <button
        type="button"
        className="tp-nav-item unavailable"
        disabled
        title="Modulo en desarrollo"
      >
        <Settings size={19} />
        <span>Configuracion</span>
      </button>

      <div className="tp-sidebar-bottom">

        <div className="tp-private-space">

          <Lock size={18} />

          <div>
            <strong>Local Workspace</strong>
            <small>Procesamiento local</small>
          </div>

        </div>

        <div className="tp-version">
          GOLDEN ECLIPSE
          <span>v0.3</span>
        </div>

      </div>

    </aside>
  );
}

interface TopbarProps {
  view: WorkspaceView;
  aiReady: boolean;
  onHelp: () => void;
}

export function Topbar({
  view,
  aiReady,
  onHelp
}: TopbarProps) {

  return (
    <header className="tp-topbar">

      <div className="tp-breadcrumb">

        <Layers size={17} />

        <span>Workspace</span>

        <ChevronRight size={15} />

        <strong>
          {view === 'api'
            ? 'API Testing'
            : view === 'history'
              ? 'Historial y reportes'
              : 'Test Plans'}
        </strong>

      </div>

      <div className="tp-topbar-actions">

        <div
          className={
            `tp-engine ${aiReady ? 'online' : 'offline'}`
          }
          role="status"
        >

          <span className="tp-status-dot" />

          {aiReady
            ? 'Local Engine'
            : 'IA no disponible'}

        </div>

        <button
          type="button"
          className="tp-icon-button"
          aria-label="Abrir guia de ayuda"
          onClick={onHelp}
        >
          <HelpCircle size={21} />
        </button>

        <div className="tp-avatar">
          TP
        </div>

      </div>

    </header>
  );
}
