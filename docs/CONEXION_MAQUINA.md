# Conexión con la máquina del taller

Qué se sabe del láser de KORT, qué puede leer la pasarela hoy y qué falta
averiguar. **Todo es de sólo lectura**: nada de lo que está acá le manda
órdenes, programas ni parámetros al CNC ni a la fuente.

## Lo que se sabe (dic 2026)

| Equipo | Dato | Confianza |
|---|---|---|
| Fuente láser | MAX Photonics, serie MFSC (CW), 3 kW | 🟢 lo dijo Santiago |
| Software del control | CutAhead 2.0 | 🟢 lo dijo Santiago |
| Placa / controlador | Probablemente Raytools (CutAhead es de Raytools; sus controles son XC3000S, XC3000, AX3000T, por EtherCAT o pulso-dirección) | 🟡 a confirmar en la máquina |

### Fuente MAX MFSC 3000-4000 W (manual del fabricante)

- Panel trasero: puerto **ETHERNET** y conector **CTRL** (págs. 17 y 28-29).
- Comunicación por **RS232 o Ethernet**, IP de fábrica `192.168.0.178`, con el
  software de monitoreo "G3-Series" de MAX (págs. 31-32). **El protocolo no
  está publicado** en el manual: no hay registros ni comandos.
- El conector CTRL tiene una **salida de falla (contacto seco)**, una **salida
  de estado** y la entrada analógica 0-10 V de potencia (págs. 28-29).
- Alarmas que informa: PD, caudal del chiller, sobretemperatura,
  sobrecorriente, QBH, parada de emergencia, error de RS232 (pág. 35).

### CutAhead / Raytools

No encontramos documentación pública de una interfaz de datos (ni Modbus, ni
OPC UA, ni MTConnect, ni API). Los controles Raytools sí exportan el registro
de alarmas a archivo. Sin confirmar el modelo de control no se puede decir más.

## Tres caminos, del más seguro al que más dice

1. **Contactos secos de la fuente → módulo de entradas digitales Modbus TCP.**
   Ya está implementado (`node scripts/puente-maquina.js --ejemplo contactos`).
   Da: emitiendo sí/no y falla sí/no, con hora. Alcanza para horas de haz,
   tiempo ocioso y alarmas de la fuente. Es sólo lectura **por construcción
   eléctrica**. ⚠️ Lo cablea un electricista, sin tensión, después de
   confirmar los pines, si el contacto es NA o NC, y si el control ya usa esa
   salida.
2. **Ethernet de la fuente.** Daría potencia, temperatura y horas. Hace falta
   el documento de protocolo de MAX (pedirlo al vendedor de la máquina o a
   MAX) y confirmar que leer no interfiere con el control. Sin protocolo
   escrito, **no se adivina**.
3. **Archivos de CutAhead.** Si el control guarda registros de alarmas o de
   trabajos en la PC de la máquina, la pasarela podría leerlos sin tocar
   nada. Depende de qué archivos existan.

## Qué mirar en la máquina (para Santiago)

Con fotos alcanza:

1. **La caja del control** (dentro del gabinete eléctrico o detrás de la PC):
   la etiqueta con marca y modelo (por ejemplo `XC3000S`).
2. **CutAhead → menú Ayuda / Acerca de**: versión exacta y, si lo dice, el
   modelo de control.
3. **La etiqueta de la fuente MAX**: modelo exacto (por ejemplo
   `MFSC-3000X`) y versión.
4. **El panel trasero de la fuente**: qué cables están conectados al puerto
   ETHERNET, al RS232 y al conector CTRL, y a dónde van.
5. **La PC de la máquina**: si tiene un puerto de red libre o está en la red
   del taller.
6. Si se puede, la carpeta donde CutAhead guarda registros (`log`, `alarm`).
