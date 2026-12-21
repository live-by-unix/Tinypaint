export interface PaletteDef {
  id: string;
  name: string;
  colors: string[]; // hex
}

/** Classic palettes inspired by well-known pixel-art color sets. */
export const PALETTES: PaletteDef[] = [
  {
    id: 'pico8',
    name: 'PICO-8',
    colors: [
      '#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f',
      '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436',
      '#29adff', '#83769c', '#ff77a8', '#ffccaa',
    ],
  },
  {
    id: 'endesga16',
    name: 'Endesga 16',
    colors: [
      '#e4a672', '#b86f50', '#733e39', '#3e2731', '#a22633', '#e43b44',
      '#f77622', '#feae34', '#fee761', '#63c74d', '#3e8948', '#265c42',
      '#193c3e', '#124e89', '#0099db', '#2ce8f5',
    ],
  },
  {
    id: 'resurrect64',
    name: 'Resurrect 64',
    colors: [
      '#2e222f', '#3e3546', '#625565', '#966c6c', '#ab947a', '#694f62',
      '#7f708a', '#9babb2', '#c7dcd0', '#ffffff', '#6e2727', '#b33831',
      '#ea4f36', '#f57d4a', '#ae2334', '#e83b3b',
      '#fb6b1d', '#f79617', '#f9c22b', '#7a3045', '#9e4539', '#cd683d',
      '#e6904e', '#fbb954', '#4c3e24', '#676633', '#a2a947', '#d5e04b',
      '#fbff86', '#165a4c', '#239063', '#1ebc73', '#91db69', '#cddf6c',
      '#a7f070', '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6',
      '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57', '#984b43',
      '#5a6986', '#e4e4e4', '#e5ebf1', '#f0f2f4', '#d9e2ec', '#f5faff',
    ],
  },
  {
    id: 'slso8',
    name: 'Sweetie 16',
    colors: [
      '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070',
      '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7',
      '#f4f4f4', '#94b0c2', '#566c86', '#333c57',
    ],
  },
  {
    id: 'gameboy',
    name: 'Game Boy',
    colors: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
  },
  {
    id: 'grayscale',
    name: 'Grayscale',
    colors: [
      '#000000', '#1c1c1c', '#383838', '#555555', '#717171', '#8e8e8e',
      '#aaaaaa', '#c6c6c6', '#e3e3e3', '#ffffff',
    ],
  },
  {
    id: 'warm',
    name: 'Warm',
    colors: [
      '#2b0d0e', '#521d16', '#8f3a20', '#cd6133', '#f09349', '#ffd166',
      '#fbf3c8', '#e8f4f8', '#b7dde8', '#8fb8ca', '#5d8ba4', '#3a6478',
      '#243040', '#2b0d0e',
    ],
  },
  {
    id: 'ocean',
    name: 'Ocean',
    colors: [
      '#001d3d', '#003566', '#005b96', '#0079b6', '#00a5c6', '#48cae4',
      '#ade8f4', '#caf0f8', '#f0faff', '#ffffff', '#90e0ef', '#00b4d8',
      '#0077b6', '#023e8a', '#03045e', '#000814',
    ],
  },
];

export const DEFAULT_PALETTE = PALETTES[0].colors.slice();
