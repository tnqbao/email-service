async function main(): Promise<void> {
  // TODO: Wire RabbitMQ / standalone adapters with application service
  console.log('email-service standalone bootstrap initialized');
}

main().catch((err) => {
  console.error('Fatal error in standalone bootstrap:', err);
  process.exit(1);
});
