import type { Box, Place } from './geo.ts';

export const COUNTRY: Box = { west: -9.64, east: -6.74, south: 36.84, north: 42.28 };

export interface Area {
	id: string;
	name: string;
	box: Box;
	places: Place[];
}

/** Where stations are too close together for the map of the country. */
export const AREAS: Area[] = [
	{
		id: 'porto',
		name: 'Porto e arredores',
		box: { west: -8.76, east: -8.25, south: 40.985, north: 41.363 },
		places: [
			{ name: 'São Bento', lon: -8.61022, lat: 41.14557, side: 'left' },
			{ name: 'Campanhã', lon: -8.58484, lat: 41.14872, side: 'right' },
			{ name: 'Ermesinde', lon: -8.55419, lat: 41.21704, side: 'left' },
			{ name: 'Trofa', lon: -8.54757, lat: 41.33744, side: 'left' },
			{ name: 'Penafiel', lon: -8.29493, lat: 41.21776, side: 'left' },
			{ name: 'Espinho', lon: -8.64435, lat: 41.00651, side: 'right' },
		],
	},
	{
		id: 'lisboa',
		name: 'Lisboa e arredores',
		box: { west: -9.475, east: -8.965, south: 38.59, north: 38.968 },
		places: [
			{ name: 'Sintra', lon: -9.38545, lat: 38.79929, side: 'above' },
			{ name: 'Cacém', lon: -9.29842, lat: 38.76643, side: 'below' },
			{ name: 'Amadora', lon: -9.23603, lat: 38.75983, side: 'above' },
			{ name: 'Cascais', lon: -9.41819, lat: 38.70079, side: 'below' },
			{ name: 'Algés', lon: -9.22945, lat: 38.69833, side: 'below' },
			{ name: 'Oriente', lon: -9.09909, lat: 38.76776, side: 'right' },
			{ name: 'Santa Apolónia', lon: -9.12075, lat: 38.71584, side: 'right' },
			{ name: 'Alverca', lon: -9.0342, lat: 38.8898, side: 'left' },
			{ name: 'Pragal', lon: -9.17957, lat: 38.66617, side: 'left' },
			{ name: 'Barreiro', lon: -9.07944, lat: 38.65248, side: 'below' },
		],
	},
];

/** Names that make the country readable at a glance, whether or not trains were seen there. */
export const CITIES: Place[] = [
	{ name: 'Valença', lon: -8.63942, lat: 42.02468, side: 'right' },
	{ name: 'Viana', lon: -8.83142, lat: 41.69518, side: 'left' },
	{ name: 'Braga', lon: -8.43437, lat: 41.5486, side: 'right' },
	{ name: 'Régua', lon: -7.78355, lat: 41.15865, side: 'above' },
	{ name: 'Pocinho', lon: -7.12349, lat: 41.13028, side: 'above' },
	{ name: 'Guarda', lon: -7.23934, lat: 40.5515, side: 'above' },
	{ name: 'Aveiro', lon: -8.64076, lat: 40.64342, side: 'left' },
	{ name: 'Coimbra', lon: -8.4405, lat: 40.22472, side: 'right' },
	{ name: 'Figueira da Foz', lon: -8.84837, lat: 40.14855, side: 'left' },
	{ name: 'Covilhã', lon: -7.49613, lat: 40.27749, side: 'left' },
	{ name: 'Castelo Branco', lon: -7.4907, lat: 39.81812, side: 'left' },
	{ name: 'Entroncamento', lon: -8.47388, lat: 39.46171, side: 'above' },
	{ name: 'Santarém', lon: -8.67524, lat: 39.2421, side: 'right' },
	{ name: 'Caldas', lon: -9.14016, lat: 39.40647, side: 'left' },
	{ name: 'Elvas', lon: -7.14229, lat: 38.89552, side: 'below' },
	{ name: 'Évora', lon: -7.90722, lat: 38.56047, side: 'right' },
	{ name: 'Setúbal', lon: -8.88497, lat: 38.53054, side: 'below' },
	{ name: 'Beja', lon: -7.85846, lat: 38.01837, side: 'right' },
	{ name: 'Lagos', lon: -8.67159, lat: 37.10853, side: 'below' },
	{ name: 'Faro', lon: -7.9412, lat: 37.02021, side: 'below' },
	{ name: 'Vila Real de Sto. António', lon: -7.42143, lat: 37.19978, side: 'above' },
];
