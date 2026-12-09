import { publicNode } from './reports.mjs';

export const defaultNodeId = 'CRSNA-001';

export const nodeSites = [
  { id: defaultNodeId, location: 'ITB Kampus Ganesha', lat: -6.8912, lng: 107.6109 },
  { id: 'CRSNA-002', location: 'Jalan Cihampelas', lat: -6.8921, lng: 107.6003 },
  { id: 'CRSNA-003', location: 'Jalan Dipati Ukur', lat: -6.8861, lng: 107.6196 },
  { id: 'CRSNA-004', location: 'Jalan Siliwangi', lat: -6.8804, lng: 107.6101 },
  { id: 'CRSNA-005', location: 'Jalan Cipaganti Utara', lat: -6.8813, lng: 107.5974 },
  { id: 'CRSNA-006', location: 'Jalan Cisitu Lama', lat: -6.8699, lng: 107.6107 },
  { id: 'CRSNA-007', location: 'Jalan Tubagus Ismail', lat: -6.8761, lng: 107.6228 },
  { id: 'CRSNA-008', location: 'Jalan Wastukencana', lat: -6.9023, lng: 107.6086 },
  { id: 'CRSNA-009', location: 'Lapangan Gasibu', lat: -6.9002, lng: 107.6190 },
  { id: 'CRSNA-010', location: 'Jalan Pasteur Timur', lat: -6.9024, lng: 107.5991 },
];

const locations = new Map(nodeSites.map(({ id, location }) => [id, location]));

export function getNodeDetails(value) {
  const id = publicNode(value);
  return { id, location: locations.get(id) ?? '' };
}
