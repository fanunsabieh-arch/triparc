import React from 'react';
import {
  Footprints,
  Bus,
  TrainFront,
  CarTaxiFront,
  Car,
  Bike,
  Plane,
} from 'lucide-react';
import { TransitMode } from '../types/trip';

export const TRANSIT_MODE_ORDER: TransitMode[] = [
  'walk',
  'transit',
  'train',
  'taxi',
  'drive',
  'bike',
  'flight',
];

export const TRANSIT_MODE_ICONS: Record<
  TransitMode,
  React.FC<{ className?: string }>
> = {
  walk: Footprints,
  transit: Bus,
  train: TrainFront,
  taxi: CarTaxiFront,
  drive: Car,
  bike: Bike,
  flight: Plane,
};

export const TRANSIT_MODE_BADGE_CLASS: Record<TransitMode, string> = {
  walk: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  transit: 'bg-blue-50 text-blue-700 border-blue-200/80',
  train: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  taxi: 'bg-amber-50 text-amber-800 border-amber-200/80',
  drive: 'bg-slate-100 text-slate-700 border-slate-200',
  bike: 'bg-teal-50 text-teal-700 border-teal-200/80',
  flight: 'bg-violet-50 text-violet-700 border-violet-200/80',
};

export const TransitModeIcon: React.FC<{
  mode: TransitMode;
  className?: string;
}> = ({ mode, className = 'w-3.5 h-3.5' }) => {
  const Icon = TRANSIT_MODE_ICONS[mode] ?? Bus;
  return <Icon className={className} />;
};
