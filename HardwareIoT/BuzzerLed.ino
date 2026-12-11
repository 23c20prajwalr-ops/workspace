
#define BUZZER_PIN 18
#define RED_LED 25
#define GREEN_LED 26

void setup() {

    pinMode(BUZZER_PIN, OUTPUT);
    pinMode(RED_LED, OUTPUT);
    pinMode(GREEN_LED, OUTPUT);

    Serial.begin(115200);

    Serial.println("ESP32 LED AND BUZZER TEST");
}

void loop() {

    // TEST 1: GREEN LED
    Serial.println("Green LED ON");

    digitalWrite(GREEN_LED, HIGH);
    digitalWrite(RED_LED, LOW);
    digitalWrite(BUZZER_PIN, LOW);

    delay(1000);

    // TEST 2: RED LED
    Serial.println("Red LED ON");

    digitalWrite(GREEN_LED, LOW);
    digitalWrite(RED_LED, HIGH);

    delay(1000);

    // TEST 3: BOTH LEDs
    Serial.println("Both LEDs ON");

    digitalWrite(GREEN_LED, HIGH);
    digitalWrite(RED_LED, HIGH);

    delay(1000);

    // TEST 4: BUZZER
    Serial.println("Buzzer ON");

    digitalWrite(GREEN_LED, LOW);
    digitalWrite(RED_LED, LOW);
    digitalWrite(BUZZER_PIN, HIGH);

    delay(500);

    digitalWrite(BUZZER_PIN, LOW);

    delay(500);

    // TEST 5: BLINK BOTH LEDs WITH BUZZER
    Serial.println("Combined alert test");

    for (int i = 0; i < 5; i++) {

        digitalWrite(RED_LED, HIGH);
        digitalWrite(GREEN_LED, HIGH);
        digitalWrite(BUZZER_PIN, HIGH);

        delay(250);

        digitalWrite(RED_LED, LOW);
        digitalWrite(GREEN_LED, LOW);
        digitalWrite(BUZZER_PIN, LOW);

        delay(250);
    }

    Serial.println("Test cycle completed!");

    delay(2000);
}
