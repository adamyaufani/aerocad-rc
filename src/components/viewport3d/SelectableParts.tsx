import React, { useEffect, useMemo, useState } from 'react';
import type * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { Edges } from '@react-three/drei';
import { usePlaneStore } from '../../store/usePlaneStore';
import { computeModel } from '../../core/model';
import { getMaterial } from '../../core/materials/materials';
import {
  buildPartsGeometry,
  buildStructuralParts,
  type StructuralPart,
} from '../../core/parts/structuralParts';
import type { WingStressResult } from '../../core/structure/wingStress';

interface SelectablePartsProps {
  stress: WingStressResult;
  applyFlex: boolean;
}

interface PartMeshEntry {
  part: StructuralPart;
  geometry: THREE.BufferGeometry;
}

/**
 * Renders every flat structural part (ribs, formers, firewall, trays, joiner, built-up tail)
 * as an individually clickable mesh so users can click any part in the 3D viewport to inspect
 * or override its material/thickness.
 */
export const SelectableParts: React.FC<SelectablePartsProps> = ({ stress, applyFlex }) => {
  const cfg = usePlaneStore((s) => s.config);
  const selectedPartId = usePlaneStore((s) => s.selectedPartId);
  const setSelectedPartId = usePlaneStore((s) => s.setSelectedPartId);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const entries = useMemo<PartMeshEntry[]>(() => {
    const parts = applyFlex
      ? buildStructuralParts(cfg, { stress, applyFlex: true })
      : computeModel(cfg).parts;
    return parts.map((part) => ({
      part,
      geometry: buildPartsGeometry([part]),
    }));
  }, [cfg, stress, applyFlex]);

  useEffect(() => {
    return () => {
      for (const e of entries) e.geometry.dispose();
    };
  }, [entries]);

  useEffect(() => {
    document.body.style.cursor = hoveredId ? 'pointer' : 'auto';
    return () => {
      document.body.style.cursor = 'auto';
    };
  }, [hoveredId]);

  const handleClick = (id: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    setSelectedPartId(selectedPartId === id ? null : id);
  };

  return (
    <group>
      {entries.map(({ part, geometry }) => {
        const isSelected = selectedPartId === part.id;
        const isHovered = hoveredId === part.id;
        const matSpec = getMaterial(part.material);
        const isOverridden = Boolean(cfg.partOverrides?.[part.id]);
        const baseColor = isSelected ? '#f97316' : matSpec.colorHex;
        const edgeColor = isSelected
          ? '#fff7ed'
          : isHovered
            ? '#fb923c'
            : part.kind === 'firewall' || part.kind === 'battery_tray'
              ? '#78350f'
              : '#475569';

        return (
          <mesh
            key={part.id}
            geometry={geometry}
            onClick={handleClick(part.id)}
            onPointerOver={(e) => {
              e.stopPropagation();
              setHoveredId(part.id);
            }}
            onPointerOut={(e) => {
              e.stopPropagation();
              setHoveredId((cur) => (cur === part.id ? null : cur));
            }}
          >
            <meshStandardMaterial
              color={baseColor}
              emissive={isSelected ? '#ea580c' : isHovered ? '#f97316' : isOverridden ? '#0284c7' : '#000000'}
              emissiveIntensity={isSelected ? 0.35 : isHovered ? 0.18 : isOverridden ? 0.12 : 0}
              roughness={part.kind === 'firewall' ? 0.55 : 0.65}
            />
            <Edges threshold={part.kind === 'firewall' || part.kind === 'battery_tray' ? 20 : 25} color={edgeColor} />
          </mesh>
        );
      })}
    </group>
  );
};
