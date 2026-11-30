import React from 'react';
import { Activity, BatteryCharging, Box, Layers, Plane } from 'lucide-react';
import { usePlaneStore } from '../../store/usePlaneStore';
import type { WeightBalanceResult } from '../../core/aero/weightAndBalance';
import type { WingStressResult } from '../../core/structure/wingStress';
import type { AeroSimResult } from '../../core/aero/aerodynamics';
import { AirframeTab } from './tabs/AirframeTab';
import { WingTab } from './tabs/WingTab';
import { FuselageTab } from './tabs/FuselageTab';
import { ElecCgTab } from './tabs/ElecCgTab';
import { SimTab } from './tabs/SimTab';

interface InspectorPanelProps {
  isOpen: boolean;
  onClose: () => void;
  wb: WeightBalanceResult;
  stress: WingStressResult;
  aero: AeroSimResult;
}

/** Parameter sidebar: tab bar + one component per tab (see ./tabs). */
export const InspectorPanel: React.FC<InspectorPanelProps> = ({ isOpen, wb, stress, aero }) => {
  const inspectorTab = usePlaneStore((s) => s.inspectorTab);
  const setInspectorTab = usePlaneStore((s) => s.setInspectorTab);

  return (
    <aside className={`inspector-sidebar ${isOpen ? 'open' : ''}`}>
      {/* 5 Focused CAD Category Tabs */}
      <div className="inspector-tabs">
        {(
          [
            ['airframe', 'Plane', Plane],
            ['wing', 'Wing', Layers],
            ['fuselage', 'Body', Box],
            ['battery', 'Elec/CG', BatteryCharging],
            ['sim', 'Sim', Activity],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            className={`insp-tab ${inspectorTab === id ? 'active' : ''}`}
            onClick={() => setInspectorTab(id)}
          >
            <Icon size={14} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="inspector-scroll">
        {/* ================= TAB 1: AIRFRAME, GLOBAL SCALE & MIXED MATERIALS ================= */}
        {inspectorTab === 'airframe' && <AirframeTab />}

        {/* ================= TAB 2: WING, AIRFOIL CARDS (KFm/MH60/NACA), CUT & SPARS ================= */}
        {inspectorTab === 'wing' && <WingTab wb={wb} />}

        {/* ================= TAB 3: FUSELAGE, TAIL & PROPULSION ================= */}
        {inspectorTab === 'fuselage' && <FuselageTab />}

        {/* ================= TAB 4: BATTERY BAY, 3D ELECTRONICS (ELEC) & CG CALCULATOR ================= */}
        {inspectorTab === 'battery' && <ElecCgTab wb={wb} />}

        {/* ================= TAB 5: SIMULASI STRUKTUR & AERODINAMIKA ================= */}
        {inspectorTab === 'sim' && <SimTab wb={wb} stress={stress} aero={aero} />}
      </div>
    </aside>
  );
};
