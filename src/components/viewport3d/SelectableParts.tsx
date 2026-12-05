import React, { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { Edges } from '@react-three/drei';
import { usePlaneStore } from '../../store/usePlaneStore';
import { getMaterial } from '../../core/materials/materials';
import type { PartMeshItem, StickMeshItem } from '../../core/geometry/aircraftGeometry';
import { overrideKey } from '../../core/parts/structuralParts';
import type { StructuralPart } from '../../core/parts/types';
import { buildPartEdgesGeometry } from '../../core/parts/partGeometry';

/**
 * Renders every flat structural part (ribs, formers, firewall, trays, joiner, built-up tail)
 * using the pre-built geometries from `AircraftMeshes.partMeshes` (zero duplicate extrusions).
 * Only mounts `<Edges>` on the hovered/selected part to keep slider dragging at 60fps.
 */
export const SelectableParts: React.FC<{ items: PartMeshItem[] }> = ({ items }) => {
  const partOverrides = usePlaneStore((s) => s.config.partOverrides);
  const selectedPartId = usePlaneStore((s) => s.selectedPartId);
  const setSelectedPartId = usePlaneStore((s) => s.setSelectedPartId);
  const hiddenPartIds = usePlaneStore((s) => s.hiddenPartIds);
  const hiddenSet = useMemo(() => new Set(hiddenPartIds), [hiddenPartIds]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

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
      {items.map(({ part, geometry }) => {
        if (hiddenSet.has(part.id)) return null;
        const isSelected = selectedPartId === part.id;
        const isHovered = hoveredId === part.id;
        const matSpec = getMaterial(part.material);
        const isOverridden = Boolean(partOverrides?.[overrideKey(part.id)]);
        const baseColor = isSelected ? '#f97316' : matSpec.colorHex;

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
            {(isSelected || isHovered) &&
              (part.warp ? (
                <WarpedEdges part={part} color={isSelected ? '#fff7ed' : '#fb923c'} />
              ) : (
                <Edges threshold={25} color={isSelected ? '#fff7ed' : '#fb923c'} />
              ))}
          </mesh>
        );
      })}
    </group>
  );
};

/** Edge highlight of a bent part, built from its flat extrusion (see buildPartEdgesGeometry). */
const WarpedEdges: React.FC<{ part: StructuralPart; color: string }> = ({ part, color }) => {
  const geo = useMemo(() => buildPartEdgesGeometry(part), [part]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <lineSegments geometry={geo} raycast={() => null}>
      <lineBasicMaterial color={color} />
    </lineSegments>
  );
};

/**
 * Renders internal strip stock (wing LE/TE strips and fuselage longerons) using the pre-built
 * geometries from `AircraftMeshes.stickMeshes` (zero duplicate builds).
 */
export const SelectableSticks: React.FC<{ items: StickMeshItem[] }> = ({ items }) => {
  const selectedPartId = usePlaneStore((s) => s.selectedPartId);
  const setSelectedPartId = usePlaneStore((s) => s.setSelectedPartId);
  const hiddenPartIds = usePlaneStore((s) => s.hiddenPartIds);
  const hiddenSet = useMemo(() => new Set(hiddenPartIds), [hiddenPartIds]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    if (hoveredId) document.body.style.cursor = 'pointer';
    return () => {
      if (hoveredId) document.body.style.cursor = 'auto';
    };
  }, [hoveredId]);

  return (
    <group>
      {items.map(({ stick, geometry }) => {
        const selKey = `stick:${stick.id}`;
        if (hiddenSet.has(selKey)) return null;
        const isSelected = selectedPartId === selKey;
        const isHovered = hoveredId === selKey;
        const matSpec = getMaterial(stick.material);
        return (
          <mesh
            key={stick.id}
            geometry={geometry}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedPartId(isSelected ? null : selKey);
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              setHoveredId(selKey);
            }}
            onPointerOut={(e) => {
              e.stopPropagation();
              setHoveredId((cur) => (cur === selKey ? null : cur));
            }}
          >
            <meshStandardMaterial
              color={isSelected ? '#f97316' : matSpec.colorHex}
              emissive={isSelected ? '#ea580c' : isHovered ? '#f97316' : '#000000'}
              emissiveIntensity={isSelected ? 0.38 : isHovered ? 0.2 : 0}
              roughness={0.68}
              side={THREE.DoubleSide}
            />
          </mesh>
        );
      })}
    </group>
  );
};
