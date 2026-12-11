#include <math.h>



#define MOTOR_A1 25
#define MOTOR_A2 26

#define MOTOR_B1 32
#define MOTOR_B2 33

#define GREEN_LED 16
#define RED_LED 17


const int MAX_MOTOR_PWM = 225;
const int MIN_MOTOR_PWM = 175;
const int ACCELERATION_STEP = 5;
const unsigned long MOTOR_UPDATE_INTERVAL = 30;

const float MINIMUM_RPM = 650.0;
const unsigned long RPM_UPDATE_INTERVAL = 200;
const unsigned long LOW_RPM_DURATION = 800;

const unsigned long ABNORMAL_EVENT_TIME = 17000;
const unsigned long ABNORMAL_RAMP_TIME = 2500;

const float INITIAL_TEMPERATURE = 36.0;
const float PUMP_ON_TEMP = 42.0;
const float PUMP_OFF_TEMP = 39.5;
const float CRITICAL_TEMP = 55.0;
const unsigned long TEMP_UPDATE_INTERVAL = 200;

const unsigned long MOTOR_STOP_DURATION = 2000;

const unsigned long SERIAL_UPDATE_INTERVAL = 500;



enum SystemState {
    RUNNING,
    STOPPING,
    WAITING_FOR_RESET
};

SystemState systemState = RUNNING;



int currentMotorPWM = 0;
int targetMotorPWM = MAX_MOTOR_PWM;
int motorStartPWM = 0;
unsigned long motorRunStart = 0;
unsigned long lastMotorUpdate = 0;
unsigned long stopStartTime = 0;

float simulatedRPM = 0.0;
unsigned long lastRPMUpdate = 0;
unsigned long lowRPMStart = 0;
bool abnormalEventStarted = false;

float simulatedTemperature = INITIAL_TEMPERATURE;
unsigned long lastTemperatureUpdate = 0;

bool oilPumpON = false;

bool faultDetected = false;
const char* faultMessage = "NORMAL";

unsigned long lastSerialUpdate = 0;

int greenBrightness = 0;
int redBrightness = 0;



void setMotorA(int pwm) {
    pwm = constrain(pwm, 0, 255);
    digitalWrite(MOTOR_A2, LOW);
    analogWrite(MOTOR_A1, pwm);
    currentMotorPWM = pwm;
}



void controlOilPump(bool state) {
    if (state == oilPumpON) {
        return;
    }

    if (state) {
        digitalWrite(MOTOR_B1, HIGH);
        digitalWrite(MOTOR_B2, LOW);
        oilPumpON = true;
        Serial.println();
        Serial.println(">>> OIL PUMP STARTED <<<");
    } else {
        digitalWrite(MOTOR_B1, LOW);
        digitalWrite(MOTOR_B2, LOW);
        oilPumpON = false;
        Serial.println();
        Serial.println(">>> OIL PUMP STOPPED <<<");
    }
}



void initializeSimulation() {
    Serial.println();
    Serial.println("====================================");
    Serial.println(" AUTOMATIC LUBRICATION SIMULATION");
    Serial.println(" STARTING NEW DEMONSTRATION CYCLE");
    Serial.println("====================================");

    currentMotorPWM = 0;
    motorStartPWM = 0;
    targetMotorPWM = MAX_MOTOR_PWM;
    motorRunStart = millis();
    lastMotorUpdate = millis();
    setMotorA(0);

    simulatedRPM = 0.0;
    lastRPMUpdate = millis();
    lowRPMStart = 0;
    abnormalEventStarted = false;

    simulatedTemperature = INITIAL_TEMPERATURE;
    lastTemperatureUpdate = millis();

    controlOilPump(false);

    faultDetected = false;
    faultMessage = "NORMAL";
    stopStartTime = 0;
    systemState = RUNNING;

    greenBrightness = 0;
    redBrightness = 0;
    analogWrite(GREEN_LED, 0);
    analogWrite(RED_LED, 0);

    Serial.println("SHAFT MOTOR: STARTING");
    Serial.println("SIMULATED RPM MONITORING: ACTIVE");
    Serial.println("SIMULATED TEMPERATURE: ACTIVE");
    Serial.println("OIL CIRCULATION: READY");
    Serial.println("FAULT DEMONSTRATION TARGET: UNDER 30 SECONDS");
    Serial.println();
}



void updateMotorSpeed() {
    unsigned long now = millis();

    if (now - lastMotorUpdate < MOTOR_UPDATE_INTERVAL) {
        return;
    }
    lastMotorUpdate = now;

    if (systemState == RUNNING) {
        float elapsedSeconds = (now - motorRunStart) / 1000.0;

        // Create visible but smooth normal speed variation.
        float variation = 18.0 * sin(elapsedSeconds * 0.8);
        targetMotorPWM = 200 + (int)variation;
        targetMotorPWM = constrain(targetMotorPWM,
        MIN_MOTOR_PWM,
    MAX_MOTOR_PWM);

if (currentMotorPWM < targetMotorPWM) {
    setMotorA(min(currentMotorPWM + ACCELERATION_STEP,
    targetMotorPWM));
} else if (currentMotorPWM > targetMotorPWM) {
    setMotorA(max(currentMotorPWM - ACCELERATION_STEP,
    targetMotorPWM));
}
    }
else if (systemState == STOPPING) {
    unsigned long elapsed = now - stopStartTime;

if (elapsed >= MOTOR_STOP_DURATION) {
    setMotorA(0);
simulatedRPM = 0;
systemState = WAITING_FOR_RESET;

Serial.println();
Serial.println("====================================");
Serial.println("       SHAFT MOTOR STOPPED");
Serial.println("       FAULT CONDITION LATCHED");
Serial.println(" PRESS ESP32 EN/RESET TO RESTART");
Serial.println("====================================");
return;
}

float progress = (float)elapsed / MOTOR_STOP_DURATION;
int newPWM = (int)(motorStartPWM * (1.0 - progress));
setMotorA(newPWM);
}
}


void updateSimulatedHallSensor() {
    if (systemState != RUNNING) {
        return;
    }

unsigned long now = millis();
if (now - lastRPMUpdate < RPM_UPDATE_INTERVAL) {
    return;
}
lastRPMUpdate = now;

unsigned long elapsed = now - motorRunStart;

float expectedRPM = (currentMotorPWM / 255.0) * 1500.0;
float noise = (float)random(-20, 21);
float rpm = expectedRPM + noise;

if (elapsed >= ABNORMAL_EVENT_TIME) {
    if (!abnormalEventStarted) {
        abnormalEventStarted = true;
    Serial.println();
Serial.println("!!! SIMULATED SHAFT ABNORMALITY !!!");
Serial.println("HALL SENSOR: RPM DROPPING");
    }

unsigned long faultElapsed = elapsed - ABNORMAL_EVENT_TIME;
float progress = (float)faultElapsed / ABNORMAL_RAMP_TIME;
progress = constrain(progress, 0.0, 1.0);

float reduction = 1.0 - (0.88 * progress);
rpm = expectedRPM * reduction + noise;
rpm = max(rpm, 100.0f);
}

simulatedRPM = rpm;

if (simulatedRPM < MINIMUM_RPM) {
    if (lowRPMStart == 0) {
        lowRPMStart = now;
    Serial.println();
Serial.println("WARNING: ABNORMAL LOW RPM");
Serial.print("DETECTED RPM: ");
Serial.println(simulatedRPM, 0);
    } else if (now - lowRPMStart >= LOW_RPM_DURATION) {
        beginFaultShutdown("SIMULATED HALL SENSOR: LOW RPM");
    }
} else {
    lowRPMStart = 0;
}
}


void beginFaultShutdown(const char* reason) {
    if (systemState != RUNNING) {
        return;
    }

faultDetected = true;
faultMessage = reason;
systemState = STOPPING;
motorStartPWM = currentMotorPWM;
stopStartTime = millis();

Serial.println();
Serial.println("!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!");
Serial.println("      ABNORMAL CONDITION");
Serial.println("      MOTOR A SHUTDOWN");
Serial.print("FAULT: ");
Serial.println(faultMessage);
Serial.println("GRADUALLY REDUCING MOTOR SPEED");
Serial.println("!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!");
}



void updateSimulatedTemperature() {
    unsigned long now = millis();
if (now - lastTemperatureUpdate < TEMP_UPDATE_INTERVAL) {
    return;
}

unsigned long deltaTime = now - lastTemperatureUpdate;
lastTemperatureUpdate = now;
float dt = deltaTime / 1000.0;

if (systemState == RUNNING) {
    if (oilPumpON) {
        simulatedTemperature -= 1.8 * dt;
    } else {
        // Running shaft gradually heats up.
        simulatedTemperature += 1.0 * dt;
    }
} else {
    if (oilPumpON) {
        simulatedTemperature -= 1.8 * dt;
    } else {
        simulatedTemperature -= 0.08 * dt;
    }
}

simulatedTemperature = constrain(simulatedTemperature, 25.0, 60.0);

if (simulatedTemperature >= PUMP_ON_TEMP) {
    controlOilPump(true);
} else if (simulatedTemperature <= PUMP_OFF_TEMP) {
    controlOilPump(false);
}

if (simulatedTemperature >= CRITICAL_TEMP &&
systemState == RUNNING) {
    Serial.println();
Serial.println("!!! CRITICAL TEMPERATURE !!!");
controlOilPump(true);
beginFaultShutdown("SIMULATED OVER TEMPERATURE");
}
}


void updateLEDs() {
    unsigned long now = millis();
float timeSeconds = now / 1000.0;

int green = 0;
int red = 0;

if (systemState == RUNNING) {
    float rpmRatio = constrain(simulatedRPM / 1500.0, 0.0, 1.0);
float breathing = 0.88 + 0.12 *
(0.5 + 0.5 * sin(timeSeconds * 2.0));
green = (int)((40.0 + rpmRatio * 200.0) * breathing);
green = constrain(green, 0, 255);

if (oilPumpON) {
    float pulse = 0.5 + 0.5 * sin(timeSeconds * 4.0);
red = (int)(25 + pulse * 145);
}

if (abnormalEventStarted &&
simulatedRPM < MINIMUM_RPM * 1.45) {
    float severity = constrain(
        1.0 - simulatedRPM / (MINIMUM_RPM * 1.45),
        0.0,
        1.0
    );

    unsigned long flashInterval =
    (unsigned long)(400.0 - severity * 250.0);
    flashInterval = max(flashInterval, 100UL);

    bool warningON = ((now / flashInterval) % 2) == 0;
    red = warningON ? 255 : 0;
}
else if (!oilPumpON &&
simulatedTemperature >= PUMP_ON_TEMP - 2.0) {
    float pulse = 0.5 + 0.5 * sin(timeSeconds * 2.0);
red = (int)(pulse * 100);
}
}
else if (systemState == STOPPING) {
    float speedRatio = (float)currentMotorPWM / MAX_MOTOR_PWM;
green = (int)(speedRatio * 180.0);

bool flash = ((now / 180) % 2) == 0;
red = flash ? 255 : 0;
}
else if (systemState == WAITING_FOR_RESET) {
    green = 0;
red = 255;
}

green = constrain(green, 0, 255);
red = constrain(red, 0, 255);

analogWrite(GREEN_LED, green);
analogWrite(RED_LED, red);

greenBrightness = green;
redBrightness = red;
}



void printLiveData() {
    unsigned long now = millis();
if (now - lastSerialUpdate < SERIAL_UPDATE_INTERVAL) {
    return;
}
lastSerialUpdate = now;

Serial.println();
Serial.println("------------------------------------");

Serial.print("ELAPSED TIME: ");
Serial.print((now - motorRunStart) / 1000.0, 1);
Serial.println(" s");

Serial.print("SHAFT RPM: ");
Serial.print(simulatedRPM, 0);
Serial.println(" RPM");

Serial.print("MOTOR A PWM: ");
Serial.print(currentMotorPWM);
Serial.println(" / 255");

Serial.print("TEMPERATURE: ");
Serial.print(simulatedTemperature, 1);
Serial.println(" C");

Serial.print("MOTOR A: ");
if (systemState == RUNNING) {
    Serial.println("RUNNING");
} else if (systemState == STOPPING) {
    Serial.println("SLOWING DOWN");
} else {
    Serial.println("STOPPED");
}

Serial.print("OIL PUMP: ");
Serial.println(oilPumpON ? "ON" : "OFF");

Serial.print("GREEN LED PWM: ");
Serial.println(greenBrightness);

Serial.print("RED LED PWM: ");
Serial.println(redBrightness);

Serial.print("SYSTEM STATUS: ");
if (systemState == RUNNING) {
    Serial.println("NORMAL");
} else if (systemState == STOPPING) {
    Serial.println("FAULT - SHUTTING DOWN");
} else {
    Serial.println("FAULT - RESET WITH ESP32 EN BUTTON");
}

Serial.println("------------------------------------");
}

void setup() {
    Serial.begin(115200);
randomSeed(micros());

Serial.println();
Serial.println("====================================");
Serial.println(" AUTOMATIC LUBRICATION SIMULATION");
Serial.println(" ESP32 DEVKIT V1");
Serial.println("====================================");

pinMode(MOTOR_A1, OUTPUT);
pinMode(MOTOR_A2, OUTPUT);
pinMode(MOTOR_B1, OUTPUT);
pinMode(MOTOR_B2, OUTPUT);

analogWriteResolution(MOTOR_A1, 8);

pinMode(GREEN_LED, OUTPUT);
pinMode(RED_LED, OUTPUT);
analogWriteResolution(GREEN_LED, 8);
analogWriteResolution(RED_LED, 8);
analogWrite(GREEN_LED, 0);
analogWrite(RED_LED, 0);

setMotorA(0);
digitalWrite(MOTOR_B1, LOW);
digitalWrite(MOTOR_B2, LOW);
oilPumpON = false;

delay(300);

initializeSimulation();

Serial.println();
Serial.println("SIMULATION RUNNING");
Serial.println("HALL SENSOR: SOFTWARE SIMULATION");
Serial.println("TEMPERATURE: SOFTWARE SIMULATION");
Serial.println("INTELLIGENT LED LIGHTING: GPIO 16 / GPIO 17");
Serial.println("AFTER FAULT: PRESS THE ESP32 PHYSICAL EN/RESET BUTTON");
}



void loop() {
    updateMotorSpeed();
updateSimulatedHallSensor();
updateSimulatedTemperature();
updateLEDs();
printLiveData();

delay(5);
}
