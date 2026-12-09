# Ryse SmartShade

Controle sus motores de persianas **Ryse SmartShade** desde Gladys, en local: abrir, cerrar, detener, fijar una posición, seguir dónde está cada persiana y usarlas en sus escenas y paneles.

## Funcionamiento

Los motores Ryse SmartShade se comunican por **Bluetooth de baja energía**. Las integraciones de Gladys se ejecutan en un contenedor aislado sin acceso al Bluetooth, así que la parte de radio la gestiona un pequeño puente, [ryse_mqtt](https://github.com/ibielopolskyi/ryse_mqtt), instalado en un equipo con Bluetooth cerca de sus persianas (una Raspberry Pi, por ejemplo). El puente habla con las persianas y publica su estado en su **broker MQTT**; esta integración se conecta al mismo broker. Todo se queda en su red local: sin cuenta Ryse, sin nube.

```
Persianas  ⇄ Bluetooth ⇄  puente ryse_mqtt  ⇄  broker MQTT  ⇄  Gladys
```

## Requisitos

1. **Un broker MQTT** en su red. La integración MQTT de Gladys instala uno (Mosquitto): su dirección es la del equipo de Gladys, puerto 1883, con el usuario y la contraseña que muestra esa integración.
2. **El puente ryse_mqtt**, en un equipo con Bluetooth al alcance de las persianas:
   - empareje cada persiana: pulse 3 veces su botón de emparejamiento y luego, con `sudo bluetoothctl`: `scan on`, localice el dispositivo `RZSS…`, después `trust <dirección>` y `connect <dirección>`, y acepte el emparejamiento;
   - escriba el archivo de configuración del puente, por ejemplo:

     ```ini
     [mqtt]
     hostname = 192.168.1.20
     username = gladys
     password = su-contraseña-mqtt

     [home_assistant]
     discovery_prefix = homeassistant
     device_name = gladys

     [ryse]
     Salon = AA:BB:CC:DD:EE:FF
     Dormitorio = 11:22:33:44:55:66

     [fast]
     Salon = true
     Dormitorio = true
     ```

   - inícielo: `python ryse_mqtt mi-config.conf`.

   `fast` mantiene abierto el enlace Bluetooth: Gladys ve al instante los movimientos lanzados desde la app Ryse o un mando, a cambio de un poco más de batería. Sin él, el puente solo se conecta a una persiana cuando recibe una orden.

Si el puente se ejecuta en el propio equipo de Gladys, desactive la integración Bluetooth de Gladys o use un segundo adaptador: dos programas no pueden compartir el mismo adaptador.

## Instalación

1. En Gladys, abra **Integraciones** y después la tienda de integraciones externas.
2. Busque **Ryse SmartShade** y haga clic en **Instalar**.
3. Espere a que arranque el contenedor: la integración aparece en la lista.

## Configuración

Abra la pestaña **Configuración** de la integración:

- **Dirección del broker MQTT**: `mqtt://<dirección>:1883` (o `mqtts://<dirección>:8883` para TLS);
- **Usuario MQTT** y **contraseña**: déjelos vacíos si su broker acepta clientes anónimos;
- **Prefijo de los topics del puente** y **Prefijo de los topics de descubrimiento**: mantenga `ryse` y `homeassistant` salvo si los cambió en el puente;
- **Persianas (opcional)**: persianas que añadir sin esperar a que el puente las anuncie, con su nombre, por ejemplo `Salón=AA:BB:CC:DD:EE:FF, Dormitorio=11:22:33:44:55:66`. Un nombre escrito aquí prevalece sobre el del puente.

Guarde y haga clic en **Probar la conexión MQTT**: el mensaje indica si el broker responde y cuántas persianas se conocen.

## Uso

Las persianas aparecen en la pestaña **Descubrimiento** de la integración en cuanto el puente las anuncia (al arrancar, o cuando una persiana envía su estado). Añádalas: cada persiana se convierte en una persiana de Gladys con dos funciones:

- **Posición**, de 0 % (cerrada) a 100 % (abierta);
- **Abrir / cerrar**, con abrir, cerrar y detener.

Funcionan con el widget de persianas del panel, la acción de escena «Controlar un dispositivo» y los comandos de voz. Cada persiana muestra una insignia **local**, o **inaccesible** cuando el puente perdió el enlace Bluetooth o el broker no responde.

## Escenas y paneles

**Disparadores de escena**

- **Una persiana terminó de moverse**: se emite una vez al final de cada movimiento, venga de Gladys, de la app Ryse o de un mando. Filtros: la persiana, la posición final (totalmente abierta, totalmente cerrada, parcialmente abierta). Variables: `position`, `previous_position`, `state`.
- **Cambio de accesibilidad de persiana**: el puente perdió o recuperó el enlace Bluetooth con una persiana (fuera de alcance, batería agotada…). Filtros: la persiana, el nuevo estado (inaccesible, de nuevo accesible). Variable: `availability`.

**Acciones de escena**

- **Mover persianas a una posición**: varias persianas, o todas si no se elige ninguna, van a la misma posición (0 = cerrada, 100 = abierta). Salida: `commanded`, el número de persianas accionadas.
- **Detener persianas**: detiene las persianas elegidas (o todas). Salida: `commanded`.

**Widget del panel**

- **Persianas Ryse**: la posición en directo de hasta cinco persianas, el enlace con el broker, cuántas persianas están accesibles y abiertas, y los botones **Abrir todas** / **Cerrar todas**.

## Limitaciones

- El motor Ryse no tiene orden de parada: como la integración oficial, **detener** devuelve la persiana a la última posición que comunicó. Sin el modo `fast` del puente, es su posición de partida.
- El puente no expone el nivel de batería.
- El puente no conserva sus mensajes en el broker: tras reiniciar el puente, las posiciones reaparecen con el siguiente movimiento (o al instante con el modo `fast`).

## Ayuda

¿Una pregunta o un problema? Pregunte en el [foro de la comunidad Gladys](https://community.gladysassistant.com) o abra una issue en el [repositorio de GitHub](https://github.com/prohand/gladys-ryse-smartshade/issues).
