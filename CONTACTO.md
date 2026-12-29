# Correo del formulario público

El formulario envía las consultas a `pastues@icloud.com` mediante Resend. La dirección del visitante se utiliza como respuesta del correo.

## Configuración en Vercel

1. Verifica el dominio de envío en Resend.
2. Añade a las variables de **Production** de Vercel `RESEND_API_KEY` con una clave de envío de Resend.
3. Añade `CONTACT_FROM_EMAIL` con una dirección del dominio verificado, por ejemplo `Value90 <contacto@value90.es>`.
4. Vuelve a desplegar la aplicación.

La clave solo se utiliza en el servidor. Si falta la configuración o el proveedor rechaza el mensaje, el formulario muestra un error y conserva los datos para reintentar.

El límite de cinco envíos por hora se aplica por instancia del servidor. Para límites globales entre instancias, configura protección adicional en el alojamiento o un almacén compartido.
