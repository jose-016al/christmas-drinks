// Configuración pública del proyecto de Firebase (no es secreta: la seguridad
// está en firestore.rules).
export const firebaseConfig = {
  apiKey: "AIzaSyBsWBjvVbsJSA2rIyOaKvv-POWxXbXzT50",
  authDomain: "christmas-drinks-fc6fc.firebaseapp.com",
  projectId: "christmas-drinks-fc6fc",
  storageBucket: "christmas-drinks-fc6fc.firebasestorage.app",
  messagingSenderId: "289553444055",
  appId: "1:289553444055:web:b95383be8b4ab0939e9492",
};

// Bebidas con las que arranca la primera temporada (los precios los pone un admin).
export const bebidasIniciales = [
  "Cerveza", "Cerveza sin alcohol", "Coca-Cola", "Coca-Cola Zero",
  "Fanta naranja", "Fanta limón", "Agua",
];

export const ZONA = "Europe/Madrid";
// Segundos que tiene cada uno para deshacer un toque (las reglas permiten 15).
export const SEGUNDOS_DESHACER = 10;
// Tras apuntar una bebida, los botones se bloquean estos segundos (evita toques repetidos).
export const SEGUNDOS_BLOQUEO = 3;
// Si otra persona de la familia apuntó la misma bebida a la misma persona hace
// menos de estos minutos, se pregunta antes de apuntar otra.
export const MINUTOS_DUPLICADO = 5;
