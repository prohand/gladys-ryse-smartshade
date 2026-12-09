# Ryse SmartShade

Steuern Sie Ihre **Ryse SmartShade**-Rollomotoren lokal aus Gladys: öffnen, schließen, anhalten, eine Position anfahren, den Stand jedes Rollos verfolgen und sie in Ihren Szenen und Dashboards nutzen.

## Funktionsweise

Ryse-SmartShade-Motoren kommunizieren per **Bluetooth Low Energy**. Gladys-Integrationen laufen in einem isolierten Container ohne Zugriff auf Bluetooth. Die Funkseite übernimmt deshalb eine kleine Bridge, [ryse_mqtt](https://github.com/ibielopolskyi/ryse_mqtt), auf einem Rechner mit Bluetooth in der Nähe Ihrer Rollos (zum Beispiel einem Raspberry Pi). Die Bridge spricht mit den Rollos und veröffentlicht ihren Zustand auf Ihrem **MQTT-Broker**; diese Integration verbindet sich mit demselben Broker. Alles bleibt in Ihrem Heimnetz: kein Ryse-Konto, keine Cloud.

```
Rollos  ⇄ Bluetooth ⇄  Bridge ryse_mqtt  ⇄  MQTT-Broker  ⇄  Gladys
```

## Voraussetzungen

1. **Ein MQTT-Broker** in Ihrem Netz. Die MQTT-Integration von Gladys installiert einen (Mosquitto): Seine Adresse ist die des Gladys-Rechners, Port 1883, mit dem Benutzer und Passwort, die diese Integration anzeigt.
2. **Die Bridge ryse_mqtt** auf einem Rechner mit Bluetooth in Reichweite der Rollos:
   - koppeln Sie jedes Rollo: Drücken Sie 3-mal seine Kopplungstaste, dann mit `sudo bluetoothctl`: `scan on`, das Gerät `RZSS…` suchen, dann `trust <Adresse>` und `connect <Adresse>`, und die Kopplung bestätigen;
   - schreiben Sie die Konfigurationsdatei der Bridge, zum Beispiel:

     ```ini
     [mqtt]
     hostname = 192.168.1.20
     username = gladys
     password = ihr-mqtt-passwort

     [home_assistant]
     discovery_prefix = homeassistant
     device_name = gladys

     [ryse]
     Wohnzimmer = AA:BB:CC:DD:EE:FF
     Schlafzimmer = 11:22:33:44:55:66

     [fast]
     Wohnzimmer = true
     Schlafzimmer = true
     ```

   - starten Sie sie: `python ryse_mqtt meine-config.conf`.

   `fast` hält die Bluetooth-Verbindung offen: Gladys sieht dann sofort die Bewegungen, die über die Ryse-App oder eine Fernbedienung ausgelöst werden, bei etwas höherem Akkuverbrauch. Ohne diese Option verbindet sich die Bridge nur mit einem Rollo, wenn sie einen Befehl erhält.

Läuft die Bridge auf dem Gladys-Rechner selbst, deaktivieren Sie die Bluetooth-Integration von Gladys oder verwenden Sie einen zweiten Adapter: Zwei Programme können sich keinen Adapter teilen.

## Installation

1. Öffnen Sie in Gladys **Integrationen** und dann den Store der externen Integrationen.
2. Suchen Sie **Ryse SmartShade** und klicken Sie auf **Installieren**.
3. Warten Sie, bis der Container gestartet ist: Die Integration erscheint in der Liste.

## Konfiguration

Öffnen Sie den Tab **Konfiguration** der Integration:

- **Adresse des MQTT-Brokers**: `mqtt://<Adresse>:1883` (oder `mqtts://<Adresse>:8883` für TLS);
- **MQTT-Benutzername** und **Passwort**: leer lassen, wenn Ihr Broker anonyme Clients zulässt;
- **Topic-Präfix der Bridge** und **Topic-Präfix der Erkennung**: `ryse` und `homeassistant` beibehalten, sofern Sie sie in der Bridge nicht geändert haben;
- **Rollos (optional)**: Rollos, die ohne Meldung der Bridge hinzugefügt werden, mit Namen, zum Beispiel `Wohnzimmer=AA:BB:CC:DD:EE:FF, Schlafzimmer=11:22:33:44:55:66`. Ein hier eingetragener Name hat Vorrang vor dem der Bridge.

Speichern Sie und klicken Sie auf **MQTT-Verbindung testen**: Die Meldung zeigt, ob der Broker antwortet und wie viele Rollos bekannt sind.

## Verwendung

Die Rollos erscheinen im Tab **Erkennung** der Integration, sobald die Bridge sie meldet (beim Start oder wenn ein Rollo seinen Zustand sendet). Fügen Sie sie hinzu: Jedes Rollo wird in Gladys ein Rollladen mit zwei Funktionen:

- **Position**, von 0 % (geschlossen) bis 100 % (offen);
- **Öffnen / schließen**, mit öffnen, schließen und anhalten.

Sie funktionieren mit dem Rollladen-Widget des Dashboards, der Szenenaktion „Gerät steuern" und den Sprachbefehlen. Jedes Rollo zeigt ein Abzeichen **lokal**, oder **nicht erreichbar**, wenn die Bridge die Bluetooth-Verbindung verloren hat oder der Broker ausgefallen ist.

## Szenen und Dashboards

**Szenenauslöser**

- **Ein Rollo hat angehalten**: einmal am Ende jeder Bewegung ausgelöst, ob sie von Gladys, der Ryse-App oder einer Fernbedienung kam. Filter: das Rollo, die Endposition (ganz offen, ganz geschlossen, teilweise offen). Variablen: `position`, `previous_position`, `state`.
- **Erreichbarkeit eines Rollos geändert**: Die Bridge hat die Bluetooth-Verbindung zu einem Rollo verloren oder wiederhergestellt (außer Reichweite, Akku leer…). Filter: das Rollo, der neue Zustand (nicht erreichbar, wieder erreichbar). Variable: `availability`.

**Szenenaktionen**

- **Rollos auf Position fahren**: Mehrere Rollos, oder alle, wenn keines gewählt ist, fahren auf dieselbe Position (0 = geschlossen, 100 = offen). Ausgabe: `commanded`, die Anzahl der angesteuerten Rollos.
- **Rollos anhalten**: hält die gewählten Rollos (oder alle) an. Ausgabe: `commanded`.

**Dashboard-Widget**

- **Ryse-Rollos**: die Live-Position von bis zu fünf Rollos, die Verbindung zum Broker, die Anzahl erreichbarer und offener Rollos sowie die Tasten **Alle öffnen** / **Alle schließen**.

## Einschränkungen

- Der Ryse-Motor hat keinen Stopp-Befehl: Wie die offizielle Integration schickt **Anhalten** das Rollo auf die zuletzt gemeldete Position zurück. Ohne den Modus `fast` der Bridge ist das seine Startposition.
- Der Akkustand wird von der Bridge nicht bereitgestellt.
- Die Bridge speichert ihre Nachrichten nicht auf dem Broker: Nach einem Neustart der Bridge erscheinen die Positionen bei der nächsten Bewegung wieder (oder sofort mit dem Modus `fast`).

## Hilfe

Eine Frage oder ein Problem? Fragen Sie im [Forum der Gladys-Community](https://community.gladysassistant.com) oder eröffnen Sie ein Issue im [GitHub-Repository](https://github.com/prohand/gladys-ryse-smartshade/issues).
