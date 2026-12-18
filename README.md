# Bebidas de Navidad

Web familiar para apuntar lo que bebe cada uno en las reuniones de Navidad y repartir el gasto.

- Cada persona entra con **su QR**, sin usuario ni contraseña. Lo escanea una vez y el móvil se queda con la sesión.
- Toca una bebida para sumarse una. Tiene **10 segundos para deshacer**; después solo un admin puede corregir. Tras cada toque los botones se bloquean **3 segundos** para evitar toques repetidos.
- **Familias**: pareja e hijos forman una familia y pagan juntos. Los adultos ven el total y el detalle de la familia y pueden apuntar bebidas a su pareja y a sus hijos (después vuelve solo a "Yo").
- **Duplicados**: si otra persona de la familia apuntó la misma bebida a la misma persona hace menos de 5 minutos, se pregunta antes de apuntar otra.
- Los **niños** tienen su propio QR y solo ven y apuntan lo suyo.
- Los **admins** cambian precios, ven las cuentas por día y por temporada, el historial completo, enseñan el QR de cada uno, lo regeneran y quitan accesos.
- Hay una **temporada por año**. Las personas y sus QR se mantienen de un año a otro.

Frontend estático en GitHub Pages y Firebase (plan Spark gratuito) con Firestore y Auth anónima. No hay servidor: la seguridad está en [`firestore.rules`](firestore.rules).

## Cómo funciona el acceso

1. El QR lleva un enlace `…/?t=<token>` con un token aleatorio de 144 bits.
2. El móvil inicia sesión anónima en Firebase y guarda en `sessions/{uid}` el token que trae.
3. Las reglas comprueban en cada petición que ese token existe en `keys/{token}` y de quién es. Con eso deciden qué puede hacer: sumarse solo a sí mismo, o todo si es admin.
4. **Regenerar un QR** borra el token viejo de `keys`, y todos los móviles que lo usaban se quedan sin acceso al momento.

| Colección | Contenido |
|---|---|
| `keys/{token}` | `{pid, role}`. Se puede leer si conoces el token, pero no listar |
| `sessions/{uid}` | `{token}` del móvil |
| `members/{pid}` | `{name, family, kid, admin, active}` (`family`: id compartido por la familia) |
| `secrets/{pid}` | `{token}`. Solo admins, para enseñar el QR |
| `seasons/{sid}` | `{name, year, active}` |
| `seasons/{sid}/drinks/{did}` | `{name, price, order, hidden}` |
| `seasons/{sid}/taps/{id}` | `{pid, did, ts, undone, by}`. Nunca se borran, se anulan |

## Puesta en marcha (una sola vez)

1. **Firebase**: en el proyecto `christmas-drinks-fc6fc`, Firestore creado y **Authentication → Anónimo** activado. En **Authentication → Configuración → Dominios autorizados** tiene que estar `jose-016al.github.io`.
2. **Reglas**: en *Firestore → Reglas*, pega el contenido de `firestore.rules` y dale a **Publicar**.
3. **GitHub Pages**: en *Settings → Pages*, Source *Deploy from a branch*, rama `main` y carpeta `/ (root)`.
4. Abre `https://jose-016al.github.io/christmas-drinks/?setup`, pon tu nombre y la temporada. Te crea como primer admin con las bebidas básicas y te deja dentro.
   > Hazlo justo después de publicar las reglas: el primero que entre en `?setup` se queda como admin.
5. En **Ajustes**: pon los precios, añade a la gente eligiendo su **familia** (y marca a los niños) y marca al tito como admin.
6. En la reunión, **Ajustes → QR** de cada persona, y que lo escanee.

## Uso diario

- **Bebidas**: en *Ajustes → Bebidas y precios* se pueden añadir, ocultar y borrar. Solo se puede borrar una bebida que nadie tenga apuntada; si ya la tiene alguien, se oculta.
- **Corregir un error**: *Historial* → *Anular*. Si alguien no tiene móvil, se le apunta desde *Historial → Apuntar a alguien*.
- **Cerrar el día**: *Cuentas* → elige el día → *Descargar CSV* para tener una copia fuera.
- **El año que viene**: *Ajustes → Temporadas* → crear "Navidad 2027", copiando las bebidas, y actualizar los precios.

## Límites del plan gratuito

50.000 lecturas y 20.000 escrituras al día en Firestore. Cada persona solo descarga sus toques y los de sus hijos, así que con unas 15 personas sobra. Si algún día se pasara, deja de responder hasta el día siguiente: **nunca cobra**.

## Archivos

- `index.html`, `css/styles.css`, `js/app.js`: la app
- `js/config.js`: configuración pública de Firebase y bebidas iniciales
- `js/vendor/qrcode.js`: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), licencia MIT
- `firestore.rules`: reglas de seguridad
