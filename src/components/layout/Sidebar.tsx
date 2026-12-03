import { NavLink } from 'react-router-dom';
import { 
  Gauge, Activity, BarChart2, Radio, Settings, Download, 
  Cpu, Moon, Sun
} from 'lucide-react';
import { useStore } from '@/store/useStore';

const links = [
  { to: '/', icon: Gauge, label: 'Live Cockpit' },
  { to: '/recording', icon: Activity, label: 'Recording' },
  { to: '/analytics', icon: BarChart2, label: 'Analytics' },
  { to: '/signal', icon: Radio, label: 'Signal Quality' },
  { to: '/model', icon: Cpu, label: 'Model' },
  { to: '/export', icon: Download, label: 'Export' },
  { to: '/settings', icon: Settings, label: 'Settings' },
];

export function Sidebar() {
  const { nightMode, setNightMode } = useStore();
  
  return (
    <aside className="w-16 flex flex-col items-center bg-cockpit-surface border-r border-cockpit-border py-4 gap-1 z-20">
      {/* Logo */}
      <div className="mb-4 flex flex-col items-center">
        <div className="w-10 h-10 rounded-full border-2 border-cockpit-cyan flex items-center justify-center glow-cyan">
          <span className="font-display text-xs text-cockpit-cyan font-bold">W</span>
        </div>
      </div>
      
      {links.map(({ to, icon: Icon, label }) => (
        <NavLink
          key={to}
          to={to}
          end={to === '/'}
          title={label}
          className={({ isActive }) =>
            `w-10 h-10 rounded-lg flex items-center justify-center transition-all duration-200 group relative
            ${isActive
              ? 'bg-cockpit-cyan/10 text-cockpit-cyan border border-cockpit-cyan/30'
              : 'text-cockpit-muted hover:text-white hover:bg-white/5'
            }`
          }
        >
          {({ isActive }) => (
            <>
              <Icon size={18} />
              {isActive && (
                <span className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-cockpit-cyan rounded-r" />
              )}
              <span className="absolute left-14 bg-cockpit-card border border-cockpit-border text-white text-xs px-2 py-1 rounded whitespace-nowrap opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity z-50">
                {label}
              </span>
            </>
          )}
        </NavLink>
      ))}
      
      <div className="flex-1" />
      
      <button
        onClick={() => setNightMode(!nightMode)}
        title="Toggle night mode"
        className="w-10 h-10 rounded-lg flex items-center justify-center text-cockpit-muted hover:text-cockpit-amber transition-colors"
      >
        {nightMode ? <Sun size={16} /> : <Moon size={16} />}
      </button>
    </aside>
  );
}
