import { browserApi } from './browser-api.mjs';

export const onPages = import.meta.env.MODE === 'pages';
export const sitePath = path => import.meta.env.BASE_URL + path.replace(/^\//, '');
export const requestApi = onPages ? browserApi : (...args) => fetch(...args);
