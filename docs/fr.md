# Ryse SmartShade

Pilotez vos moteurs de stores **Ryse SmartShade** depuis Gladys, en local : ouvrir, fermer, arrêter, régler une position, suivre où en est chaque store, et les utiliser dans vos scènes et tableaux de bord.

## Fonctionnement

Les moteurs Ryse SmartShade communiquent en **Bluetooth basse consommation**. Les intégrations Gladys tournent dans un conteneur isolé qui n'a pas accès au Bluetooth : la partie radio est donc confiée à une petite passerelle, [ryse_mqtt](https://github.com/ibielopolskyi/ryse_mqtt), installée sur une machine équipée de Bluetooth proche de vos stores (un Raspberry Pi par exemple). La passerelle dialogue avec les stores et publie leur état sur votre **broker MQTT** ; cette intégration se connecte au même broker. Tout reste sur votre réseau local : ni compte Ryse, ni cloud.

```
Stores  ⇄ Bluetooth ⇄  passerelle ryse_mqtt  ⇄  broker MQTT  ⇄  Gladys
```

## Prérequis

1. **Un broker MQTT** sur votre réseau. L'intégration MQTT de Gladys en installe un (Mosquitto) : son adresse est celle de la machine Gladys, port 1883, avec l'utilisateur et le mot de passe affichés dans cette intégration.
2. **La passerelle ryse_mqtt**, sur une machine équipée de Bluetooth à portée des stores :
   - appairez chaque store : appuyez 3 fois sur son bouton d'appairage, puis avec `sudo bluetoothctl` : `scan on`, repérez l'appareil `RZSS…`, puis `trust <adresse>` et `connect <adresse>`, et acceptez l'appairage ;
   - écrivez le fichier de configuration de la passerelle, par exemple :

     ```ini
     [mqtt]
     hostname = 192.168.1.20
     username = gladys
     password = votre-mot-de-passe-mqtt

     [home_assistant]
     discovery_prefix = homeassistant
     device_name = gladys

     [ryse]
     Salon = AA:BB:CC:DD:EE:FF
     Chambre = 11:22:33:44:55:66

     [fast]
     Salon = true
     Chambre = true
     ```

   - lancez-la : `python ryse_mqtt ma-config.conf`.

   `fast` garde le lien Bluetooth ouvert : Gladys voit alors tout de suite les mouvements lancés depuis l'application Ryse ou une télécommande, au prix d'un peu plus de batterie. Sans lui, la passerelle ne se connecte à un store que lorsqu'elle reçoit une commande.

Si la passerelle tourne sur la machine Gladys elle-même, désactivez l'intégration Bluetooth de Gladys ou utilisez un second adaptateur : deux programmes ne peuvent pas partager le même adaptateur.

## Installation

1. Dans Gladys, ouvrez **Intégrations**, puis le store des intégrations externes.
2. Cherchez **Ryse SmartShade** et cliquez sur **Installer**.
3. Attendez le démarrage du conteneur : l'intégration apparaît dans la liste.

## Configuration

Ouvrez l'onglet **Configuration** de l'intégration :

- **Adresse du broker MQTT** : `mqtt://<adresse>:1883` (ou `mqtts://<adresse>:8883` pour TLS) ;
- **Utilisateur MQTT** et **mot de passe** : laissez vide si votre broker accepte les clients anonymes ;
- **Préfixe des topics de la passerelle** et **Préfixe des topics de découverte** : gardez `ryse` et `homeassistant` sauf si vous les avez changés dans la passerelle ;
- **Stores (facultatif)** : stores à ajouter sans attendre que la passerelle les annonce, avec leur nom, par exemple `Salon=AA:BB:CC:DD:EE:FF, Chambre=11:22:33:44:55:66`. Un nom saisi ici l'emporte sur celui de la passerelle.

Enregistrez, puis cliquez sur **Tester la connexion MQTT** : le message indique si le broker répond et combien de stores sont connus.

## Utilisation

Les stores apparaissent dans l'onglet **Découverte** de l'intégration dès que la passerelle les annonce (à son démarrage, ou quand un store remonte son état). Ajoutez-les : chaque store devient un volet Gladys avec deux fonctionnalités :

- **Position**, de 0 % (fermé) à 100 % (ouvert) ;
- **Ouvrir / fermer**, avec ouvrir, fermer et arrêter.

Ils fonctionnent avec le widget volet du tableau de bord, l'action de scène « Contrôler un appareil » et les commandes vocales. Chaque store affiche un badge **local**, ou **injoignable** quand la passerelle a perdu son lien Bluetooth ou que le broker est hors service.

## Scènes et tableaux de bord

**Déclencheurs de scène**

- **Un store a fini de bouger** : émis une fois à la fin de chaque mouvement, qu'il vienne de Gladys, de l'application Ryse ou d'une télécommande. Filtres : le store, la position finale (complètement ouvert, complètement fermé, partiellement ouvert). Variables : `position`, `previous_position`, `state`.
- **Joignabilité d'un store changée** : la passerelle a perdu ou retrouvé le lien Bluetooth avec un store (hors de portée, batterie vide…). Filtres : le store, le nouvel état (injoignable, de nouveau joignable). Variable : `availability`.

**Actions de scène**

- **Mettre des stores en position** : plusieurs stores, ou tous si aucun n'est choisi, vont à la même position (0 = fermé, 100 = ouvert). Sortie : `commanded`, le nombre de stores commandés.
- **Arrêter des stores** : arrête les stores choisis (ou tous). Sortie : `commanded`.

**Widget de tableau de bord**

- **Stores Ryse** : la position en direct de cinq stores au plus, le lien avec le broker, le nombre de stores joignables et ouverts, et les boutons **Tout ouvrir** / **Tout fermer**.

## Limites

- Le moteur Ryse n'a pas de commande d'arrêt : comme l'intégration officielle, **arrêter** renvoie le store à la dernière position qu'il a signalée. Sans le mode `fast` de la passerelle, c'est sa position de départ.
- Le niveau de batterie n'est pas exposé par la passerelle.
- La passerelle ne conserve pas ses messages sur le broker : après un redémarrage de la passerelle, les positions réapparaissent au mouvement suivant (ou immédiatement avec le mode `fast`).

## Aide

Une question, un problème ? Posez-la sur le [forum de la communauté Gladys](https://community.gladysassistant.com) ou ouvrez une issue sur le [dépôt GitHub](https://github.com/prohand/gladys-ryse-smartshade/issues).
