import { CARTO_API_KEY } from './config';

export const ESTILO_MAPA_TACTICO = {
  version: 8,
  sources: {
    'carto-dark': {
      type: 'raster',
      tiles: [
        `https://a.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png?key=${CARTO_API_KEY}`,
        `https://b.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png?key=${CARTO_API_KEY}`,
        `https://c.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png?key=${CARTO_API_KEY}`
      ],
      tileSize: 256,
      attribution: '&copy; CARTO & OpenStreetMap'
    },
    'esri-sat': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      ],
      tileSize: 256,
      attribution: '&copy; ESRI World Imagery'
    },
    'osm-tiles': {
      type: 'raster',
      tiles: [
        'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://c.tile.openstreetmap.org/{z}/{x}/{y}.png'
      ],
      tileSize: 256,
      attribution: '&copy; OpenStreetMap'
    }
  },
  layers: [
    {
      id: 'layer-carto-dark',
      type: 'raster',
      source: 'carto-dark',
      minzoom: 0,
      maxzoom: 20,
      layout: { visibility: 'visible' }
    },
    {
      id: 'layer-esri-sat',
      type: 'raster',
      source: 'esri-sat',
      minzoom: 0,
      maxzoom: 19,
      layout: { visibility: 'none' }
    },
    {
      id: 'layer-osm-tiles',
      type: 'raster',
      source: 'osm-tiles',
      minzoom: 0,
      maxzoom: 19,
      layout: { visibility: 'none' }
    }
  ]
};

export function aplicarCapaMapa(mapa, tipo) {
  if (!mapa) return;
  try {
    if (mapa.getLayer('layer-carto-dark')) {
      mapa.setLayoutProperty('layer-carto-dark', 'visibility', tipo === 'oscuro' ? 'visible' : 'none');
    }
    if (mapa.getLayer('layer-esri-sat')) {
      mapa.setLayoutProperty('layer-esri-sat', 'visibility', tipo === 'satelital' ? 'visible' : 'none');
    }
    if (mapa.getLayer('layer-osm-tiles')) {
      mapa.setLayoutProperty('layer-osm-tiles', 'visibility', tipo === 'calles' ? 'visible' : 'none');
    }
  } catch {}
}
