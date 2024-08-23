import math
import streamlit as st
from scipy.optimize import fsolve

from elements.node import NodeConfig
from utils.utils import create_recommendations_matrix, convert_to_megabytes


class SparkExecutorConfig(NodeConfig):
    def __init__(self, cluster, node, executor):
        super().__init__(cluster, node)
        self.executor = executor

        self.spark_executor_cores = None
        self.spark_executor_memory_overhead_percent = None
        self.spark_memory_fraction = None
        self.spark_memory_storage_fraction = None
        self.spark_offheap_memory = None
        self.spark_submit_deploy_mode = None
        self.spark_dynamicallocation_enabled = None
        self.num_executors_per_node = None
        self.spark_onheap_memory = None
        self.spark_num_executors = None

        # Attributes to store recommendation results
        self.storage_memory = None
        self.execution_memory = None
        self.user_memory = None
        self.total_memory_utilised = None
        self.total_cores_utilised = None
        self.total_physical_cores = None
        self.df = None

    def configure_executor(self):
        with self.executor:
            self.spark_executor_cores = st.number_input(
                "spark.executor.cores (cores per executor)", 1, self.yarn_cpu_vcores,
                help=""" 
                - This is the number of parallel tasks in each executor (Recommended to keep under 5 for Yarn)  
                - This defaults to 1 when using YARN and defaults to all available cores in a node when using standalone
                """, value=min(self.yarn_cpu_vcores, 5))

            if self.yarn_cpu_vcores % self.spark_executor_cores != 0:
                if self.capacity_scheduler == 'Dominant Resource Calculator':
                    st.warning(
                        f"Setting `spark.executor.cores` to {self.spark_executor_cores} will leave {self.yarn_cpu_vcores % self.spark_executor_cores} core/s per node unused & result in under-utilisation of CPU")

            self.spark_executor_memory_overhead_percent = (
                    st.number_input("spark.executor.memoryOverheadFactor %", 0, 100, value=6,
                                    help="""6%-10% ideally. Allocate more as executor size increases. This is done as non-JVM tasks need more non-JVM heap space and such tasks commonly fail with "Memory Overhead Exceeded" errors.""") / 100)
            self.spark_memory_fraction = st.number_input("spark.memory.fraction", value=0.6,
                                                         help="The default is 0.6 in Spark 3.x. Recommended to use the default")
            self.spark_memory_storage_fraction = st.number_input("spark.memory.storageFraction", value=0.5,
                                                                 help="The default is 0.5 in Spark 3.x. Recommended to use the default")
            self.spark_offheap_memory = st.number_input("spark.memory.offHeap.size (in MB)", value=0,
                                                        help="The absolute amount of memory which can be used for off-heap allocation")

            self.spark_submit_deploy_mode = st.selectbox(
                "spark.submit.deployMode", options=["client", "cluster"], help=""" \
                - The default mode in Dataproc is `client`
                - `client` mode will schedule the driver and AM on the master node
                - Using the `cluster` mode will mean that the AM will be scheduled in one of the worker nodes
                - One executor will be reserved for the AM in cluster mode. `n-1` executors will be available for actual processing
                - In the `cluster` mode, the Spark driver runs the job in the spark-submit process, and Spark logs are sent to the Dataproc job driver.
                - In the `client` mode, the Spark driver runs the job in a YARN container. Spark driver logs are not available to the Dataproc job driver.
                - This is a nice matrix to understand the different implications of this property on logging behavior - https://cloud.google.com/dataproc/docs/guides/dataproc-job-output#spark_driver_logs
                """)

            self.spark_dynamicallocation_enabled = st.selectbox("spark.dynamicAllocation.enabled",
                                                                options=["true", "false"])

            num_executors_per_node_cores = self.yarn_cpu_vcores / self.spark_executor_cores
            self.num_executors_per_node = math.floor(num_executors_per_node_cores)

            self.spark_onheap_memory = self.solve_equation(self.yarn_memory_mb,
                                                           self.spark_executor_memory_overhead_percent,
                                                           self.spark_offheap_memory, self.num_executors_per_node,
                                                           self.yarn_scheduler_minimum_allocation_mb)

            self.spark_num_executors = max(0,
                                           self.num_executors_per_node * self.num_workers) if self.spark_submit_deploy_mode == "client" else max(
                0, self.num_executors_per_node * self.num_workers) - 1

    def solve_equation(self, yarn_memory_mb, spark_executor_memory_overhead_percent, spark_offheap_memory,
                       num_executors_per_node, yarn_scheduler_minimum_allocation_mb):
        initial_guess = 0

        try:
            memory_per_container_mb = yarn_memory_mb / num_executors_per_node  # x / y

            equation = lambda z: z - math.floor(
                (memory_per_container_mb -
                 spark_offheap_memory -
                 max(384, spark_executor_memory_overhead_percent * z)) /
                yarn_scheduler_minimum_allocation_mb
            ) * yarn_scheduler_minimum_allocation_mb

            spark_onheap_memory = fsolve(equation, initial_guess)[0]

        except ZeroDivisionError:
            st.error("Number of executors per node cannot be zero")
            exit(-1)

        return int(spark_onheap_memory)

    def calculate_recommendations(self, results, revised=False):
        with results:
            if revised and self.capacity_scheduler == "Default Resource Calculator":
                revised_spark_executor_memory = self.spark_onheap_memory

                total_container_size_mb = math.ceil((self.spark_offheap_memory + max(384,
                                                                                     self.spark_executor_memory_overhead_percent * revised_spark_executor_memory) +
                                                     revised_spark_executor_memory) / self.yarn_scheduler_minimum_allocation_mb) * self.yarn_scheduler_minimum_allocation_mb

                num_executors_per_node_memory = math.floor(self.yarn_memory_mb / total_container_size_mb)
                self.spark_num_executors = max(0,
                                               num_executors_per_node_memory * self.num_workers) if self.spark_submit_deploy_mode == "client" else max(
                    0, num_executors_per_node_memory * self.num_workers) - 1

                if self.spark_num_executors > 0:
                    if math.floor(self.yarn_memory_mb % total_container_size_mb) > 0:
                        st.warning(
                            f"{math.floor(self.yarn_memory_mb % total_container_size_mb)}  MiB will be unused per node resulting in inefficient utilisation")

                    self.df = create_recommendations_matrix(self.spark_executor_cores,
                                                            self.spark_executor_memory_overhead_percent,
                                                            self.spark_memory_fraction,
                                                            self.spark_memory_storage_fraction,
                                                            self.spark_offheap_memory, self.spark_submit_deploy_mode,
                                                            revised_spark_executor_memory, self.spark_num_executors,
                                                            self.spark_dynamicallocation_enabled)

                    self.storage_memory = round(
                        (
                                revised_spark_executor_memory - 300) * self.spark_memory_storage_fraction * self.spark_memory_fraction,
                        2)
                    self.execution_memory = round(
                        (revised_spark_executor_memory - 300) * self.spark_memory_fraction * (
                                1 - self.spark_memory_storage_fraction), 2)
                    self.user_memory = round(
                        revised_spark_executor_memory - (self.storage_memory + self.execution_memory) - 300, 2)

                    self.total_memory_utilised = round(total_container_size_mb * self.spark_num_executors, 2)
                    self.total_cores_utilised = self.spark_executor_cores * self.spark_num_executors * self.num_workers

                else:
                    st.warning(
                        "No executors can be allocated with the current configurations. Please tune the parameters")
                    return

            else:
                if self.spark_num_executors > 0:
                    self.df = create_recommendations_matrix(
                        self.spark_executor_cores,
                        self.spark_executor_memory_overhead_percent,
                        self.spark_memory_fraction,
                        self.spark_memory_storage_fraction,
                        self.spark_offheap_memory,
                        self.spark_submit_deploy_mode,
                        self.spark_onheap_memory,
                        self.spark_num_executors,
                        self.spark_dynamicallocation_enabled
                    )

                else:
                    st.warning(
                        "No executors can be allocated with the current configurations. Please tune the parameters")
                    return

                self.storage_memory = round((self.spark_onheap_memory - 300) *
                                            self.spark_memory_storage_fraction * self.spark_memory_fraction, 2)
                self.execution_memory = round((self.spark_onheap_memory - 300) *
                                              self.spark_memory_fraction * (1 - self.spark_memory_storage_fraction), 2)
                self.user_memory = round(self.spark_onheap_memory -
                                         (self.storage_memory + self.execution_memory) - 300, 2)

                total_container_size_mb = math.ceil(
                    (self.spark_offheap_memory + max(384,
                                                     self.spark_executor_memory_overhead_percent * self.spark_onheap_memory) +
                     self.spark_onheap_memory) / self.yarn_scheduler_minimum_allocation_mb) * self.yarn_scheduler_minimum_allocation_mb

                self.total_memory_utilised = round(
                    total_container_size_mb * self.num_executors_per_node * self.num_workers,
                    2)
                self.total_cores_utilised = self.spark_executor_cores * \
                                            self.num_executors_per_node * self.num_workers

            self.total_physical_cores = (
                                                self.cores_per_node - 1) * self.num_workers if self.reserve_core == "Yes" else self.cores_per_node * self.num_workers
