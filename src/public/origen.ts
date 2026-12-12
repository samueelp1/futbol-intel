/** Los datos los publica GitHub cada pocos minutos. La web en equisdos.web.app (Firebase) los lee de ahí; en GitHub y en el ordenador, de al lado. */
const FIREBASE = /\.(web\.app|firebaseapp\.com)$/.test(location.hostname);
export const dataUrl = (file: string) => `${FIREBASE ? 'https://samueelp1.github.io/futbol-intel/' : './'}${file}?v=${Math.floor(Date.now() / 60000)}`;
