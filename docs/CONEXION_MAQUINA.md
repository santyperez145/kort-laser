# Conexión con la máquina del taller

Qué se sabe del láser de KORT, qué puede leer la pasarela hoy y qué falta
averiguar. **Todo es de sólo lectura**: nada de lo que está acá le manda
órdenes, programas ni parámetros al CNC ni a la fuente.

## Lo que se sabe (dic 2026)

| Equipo | Dato | Confianza |
|---|---|---|
| Fuente láser | MAX Photonics, serie MFSC (CW), 3 kW | 🟢 lo dijo Santiago |
| Software del control | CutAhead 2.0 | 🟢 lo dijo Santiago |
| Control | **Raytools XC3000S** (EtherCAT), HMI 2.4.2, NC 1.32 | 🟢 captura de "Acerca de" de CutAhead |
| PC del control | Windows 10 Pro 64 bits, i5-4590, 8 GB | 🟢 misma captura |
| Modelo exacto de la fuente y cableado | — | 🔴 faltan fotos |

### Fuente MAX MFSC 3000-4000 W (manual del fabricante)

- Panel trasero: puerto **ETHERNET** y conector **CTRL** (págs. 17 y 28-29).
- Comunicación por **RS232 o Ethernet**, IP de fábrica `192.168.0.178`, con el
  software de monitoreo "G3-Series" de MAX (págs. 31-32). **El protocolo no
  está publicado** en el manual: no hay registros ni comandos.
- El conector CTRL tiene una **salida de falla (contacto seco)**, una **salida
  de estado** y la entrada analógica 0-10 V de potencia (págs. 28-29).
- Alarmas que informa: PD, caudal del chiller, sobretemperatura,
  sobrecorriente, QBH, parada de emergencia, error de RS232 (pág. 35).

### Raytools XC3000S (manual de puesta en marcha)

- Una PC industrial con CutAhead (instalado por defecto en `C:/HMI`, §3.2.1)
  habla por EtherCAT con la placa de E/S EDS3000 y los servos (§2.2.1).
- **La fuente MAX va por señales discretas, no por red** (§2.5.1 y §7.6.7):
  potencia por analógica 0-10 V (AO3) + PWM, habilitación (DO4), obturador
  (DO9), reset (DO10) y la **alarma de la fuente entra al control por DI20**.
  O sea: la salida de falla de la fuente ya está cableada al control.
- **Baliza de tres colores** (§7.6.12): rojo DO13, amarillo DO14, verde DO15
  (por defecto; el mapa de colores a estados se configura en el control).
- No documenta Modbus, OPC UA, MTConnect, MES ni API. La licencia usa una
  app en la nube del fabricante, pero no ofrece datos de producción.
- El manual de usuario no indica dónde guarda estadísticas ni historial de
  alarmas: hay que mirar la carpeta `C:/HMI` en la PC.

## Caminos, del más seguro al que más dice

1. **La baliza → módulo de entradas digitales Modbus TCP.** ⭐ Recomendado
   para empezar. Tres entradas aisladas de 24 V en paralelo con las lámparas
   roja, amarilla y verde. Da el estado de la máquina (produciendo, en pausa,
   en alarma, en espera) con hora, sin tocar el control ni la fuente.
   Implementado: `node scripts/puente-maquina.js --ejemplo baliza`.
   ⚠️ Antes de confiar: mirar qué color prende el control en cada situación.
   Lo cablea un electricista, sin tensión.
2. **Contactos de la fuente → el mismo módulo.** Suma "la fuente está
   emitiendo / en falla". La salida de falla ya entra al control por DI20:
   leerla en paralelo es posible pero lo tiene que evaluar el electricista.
   Implementado: `--ejemplo contactos`.
3. **Archivos de CutAhead en `C:/HMI`.** Si guarda registros de alarmas o de
   trabajos, la pasarela podría leerlos (sólo leer) desde la misma PC o por
   una carpeta compartida. Depende de qué archivos haya.
4. **Ethernet de la fuente.** Potencia, temperatura y horas. Hace falta el
   documento de protocolo de MAX y confirmar que no interfiere. Sin protocolo
   escrito, no se adivina.

## Qué falta mirar en la máquina (para Santiago)

Ya está: el control (XC3000S) y la PC. Falta, con fotos:

1. **La baliza** y, si se puede, a qué bornes llegan sus cables dentro del
   gabinete.
2. **La etiqueta de la fuente MAX** (modelo exacto).
3. **El panel trasero de la fuente**: qué cables van al ETHERNET, al RS232 y
   al CTRL.
4. **Una captura de la carpeta `C:/HMI`** en la PC del control (sólo mirar,
   sin abrir ni mover nada): para ver si hay registros de alarmas o trabajos.
