
#include <Wire.h>
#include <DHT.h>

// ---------------- PIN CONFIGURATION ----------------

#define DHT_PIN 4
#define DHT_TYPE DHT11

#define ACS_PIN 34

#define BUZZER_PIN 18
#define RED_LED 25
#define GREEN_LED 26

#define SDA_PIN 21
#define SCL_PIN 22

// ---------------- SENSOR OBJECTS ----------------

DHT dht(DHT_PIN, DHT_TYPE);

// MPU9250 I2C
uint8_t mpuAddress = 0x68;
bool mpuAvailable = false;

// ACS712 configuration
// Default: ACS712 20A
// 5A  = 0.185
// 20A = 0.100
// 30A = 0.066

const float ACS_SENSITIVITY = 0.100;

// Voltage divider: 10k top, 15k bottom
const float DIVIDER_RATIO = 25.0 / 15.0;

float zeroCurrentVoltage = 2.5;

// ---------------- MPU FUNCTIONS ----------------

void writeMPU(uint8_t reg, uint8_t data) {
    Wire.beginTransmission(mpuAddress);
    Wire.write(reg);
    Wire.write(data);
    Wire.endTransmission();
}

bool readMPU(uint8_t reg, uint8_t *buffer, uint8_t length) {
    Wire.beginTransmission(mpuAddress);
    Wire.write(reg);

    if (Wire.endTransmission(false) != 0)
    return false;

    uint8_t received = Wire.requestFrom(
        (int)mpuAddress, (int)length);

        if (received != length)
        return false;

        for (int i = 0; i < length; i++) {
            buffer[i] = Wire.read();
        }

        return true;
    }

    bool initializeMPU() {

        // Check both possible I2C addresses
        for (uint8_t address : {0x68, 0x69}) {

            mpuAddress = address;

            uint8_t id;

            if (readMPU(0x75, &id, 1)) {

                if (id == 0x71 || id == 0x73) {

                    mpuAvailable = true;
                    break;
                }
            }
        }

        if (!mpuAvailable)
        return false;

        // Wake up MPU
        writeMPU(0x6B, 0x00);
        delay(100);

        // Accelerometer: +/- 2g
        writeMPU(0x1C, 0x00);

        // Gyroscope: +/- 250 degrees/sec
        writeMPU(0x1B, 0x00);

        // Digital low-pass filter
        writeMPU(0x1A, 0x03);

        return true;
    }

    void readMPUData() {

        uint8_t data[14];

        if (!readMPU(0x3B, data, 14)) {
            Serial.println("MPU read error!");
            return;
        }

        int16_t ax = (data[0] << 8) | data[1];
        int16_t ay = (data[2] << 8) | data[3];
        int16_t az = (data[4] << 8) | data[5];

        int16_t gx = (data[8] << 8) | data[9];
        int16_t gy = (data[10] << 8) | data[11];
        int16_t gz = (data[12] << 8) | data[13];

        float accelX = ax / 16384.0;
        float accelY = ay / 16384.0;
        float accelZ = az / 16384.0;

        float gyroX = gx / 131.0;
        float gyroY = gy / 131.0;
        float gyroZ = gz / 131.0;

        Serial.println("----- MPU9250 -----");

        Serial.print("Acceleration X: ");
        Serial.print(accelX);
        Serial.println(" g");

        Serial.print("Acceleration Y: ");
        Serial.print(accelY);
        Serial.println(" g");

        Serial.print("Acceleration Z: ");
        Serial.print(accelZ);
        Serial.println(" g");

        Serial.print("Gyroscope X: ");
        Serial.print(gyroX);
        Serial.println(" deg/s");

        Serial.print("Gyroscope Y: ");
        Serial.print(gyroY);
        Serial.println(" deg/s");

        Serial.print("Gyroscope Z: ");
        Serial.print(gyroZ);
        Serial.println(" deg/s");
    }

    // ---------------- DHT11 FUNCTION ----------------

    bool readDHTData() {

        float humidity = dht.readHumidity();
        float temperature = dht.readTemperature();

        Serial.println("----- DHT11 -----");

        if (isnan(humidity) || isnan(temperature)) {

            Serial.println("DHT11 reading failed!");
            return false;
        }

        Serial.print("Temperature: ");
        Serial.print(temperature);
        Serial.println(" degC");

        Serial.print("Humidity: ");
        Serial.print(humidity);
        Serial.println(" %");

        return true;
    }

    // ---------------- ACS712 FUNCTION ----------------

    float readCurrent() {

        long totalMilliVolts = 0;

        for (int i = 0; i < 20; i++) {
            totalMilliVolts += analogReadMilliVolts(ACS_PIN);
            delay(2);
        }

        float pinVoltage =
        (totalMilliVolts / 20.0) / 1000.0;

        // Reverse voltage divider
        float sensorVoltage =
        pinVoltage * DIVIDER_RATIO;

        float current =
        (sensorVoltage - zeroCurrentVoltage)
        / ACS_SENSITIVITY;

        return current;
    }

    void calibrateACS() {

        Serial.println("Calibrating ACS712...");
        Serial.println("Ensure NO CURRENT is flowing!");

        delay(2000);

        float total = 0;

        for (int i = 0; i < 100; i++) {

            float pinVoltage =
            analogReadMilliVolts(ACS_PIN) / 1000.0;

            total += pinVoltage * DIVIDER_RATIO;

            delay(10);
        }

        zeroCurrentVoltage = total / 100.0;

        Serial.print("ACS Zero Voltage: ");
        Serial.print(zeroCurrentVoltage);
        Serial.println(" V");
    }

    // ---------------- SETUP ----------------

    void setup() {

        Serial.begin(115200);

        pinMode(BUZZER_PIN, OUTPUT);
        pinMode(RED_LED, OUTPUT);
        pinMode(GREEN_LED, OUTPUT);

        digitalWrite(BUZZER_PIN, LOW);
        digitalWrite(RED_LED, LOW);
        digitalWrite(GREEN_LED, LOW);

        analogReadResolution(12);
        analogSetPinAttenuation(ACS_PIN, ADC_11db);

        // Startup indication
        digitalWrite(GREEN_LED, HIGH);
        digitalWrite(RED_LED, HIGH);

        digitalWrite(BUZZER_PIN, HIGH);
        delay(150);
        digitalWrite(BUZZER_PIN, LOW);

        delay(300);

        digitalWrite(GREEN_LED, LOW);
        digitalWrite(RED_LED, LOW);

        // Initialize I2C
        Wire.begin(SDA_PIN, SCL_PIN);

        dht.begin();

        Serial.println("\n==============================");
        Serial.println(" ESP32 DAC SENSOR TEST SYSTEM");
        Serial.println("==============================");

        // Initialize MPU9250
        if (initializeMPU()) {
            Serial.println("MPU9250: CONNECTED");
        } else {
            Serial.println("MPU9250: NOT DETECTED");
        }

        // Calibrate current sensor
        calibrateACS();

        Serial.println("System initialization complete!");
    }

    // ---------------- MAIN LOOP ----------------

    void loop() {

        Serial.println("\n\n================================");
        Serial.println("        SENSOR READINGS");
        Serial.println("================================");

        // MPU9250
        if (mpuAvailable) {
            readMPUData();
        } else {
            Serial.println("MPU9250 unavailable!");
        }

        // DHT11
        bool dhtOK = readDHTData();

        // ACS712
        Serial.println("----- ACS712 -----");

        float current = readCurrent();

        Serial.print("Current: ");
        Serial.print(current, 3);
        Serial.println(" A");

        // LED status
        bool systemOK = mpuAvailable && dhtOK;

        if (systemOK) {

            digitalWrite(GREEN_LED, HIGH);
            digitalWrite(RED_LED, LOW);

        } else {

            digitalWrite(GREEN_LED, LOW);
            digitalWrite(RED_LED, HIGH);
        }

        Serial.println("--------------------------------");
        Serial.println("Next reading in 2 seconds...");

        delay(2000);
    }

    