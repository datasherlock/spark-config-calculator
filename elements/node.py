# MIT License
#
# Copyright (c) 2024 www.jeromerajan.com
#
# Author: Jerome Rajan
# Created: 2024
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.



from elements.cluster import ClusterConfig
import streamlit as st
import math


class NodeConfig(ClusterConfig):
    def __init__(self, cluster, node):
        super().__init__(cluster)
        self.node = node
        self.total_ram_per_node = None
        self.cores_per_node = None
        self.os_memory_percentage = None
        self.yarn_memory_mb = None
        self.yarn_scheduler_minimum_allocation_mb = None
        self.yarn_cpu_vcores = None
        self.reserve_core = None
        self.oversubscribe_cpu = None
        self.total_yarn_memory_mb = None

    def configure_node(self):
        with self.node:
            self.total_ram_per_node = st.number_input("Total RAM per node in GB", value=16,
                                                      help="This is the total physical RAM available per node")
            self.cores_per_node = st.number_input("Cores per node", 1, 100, value=4)
            self.os_memory_percentage = st.number_input(
                "Percentage of memory to leave for the OS", value=20,
                help="""Default is 20%. Dataproc sets this value to 80-90% of the total memory depending on the machine type"""
            )
            self.yarn_memory_mb = math.floor(st.number_input(
                "yarn.nodemananger.resource.memory-mb",
                value=self.total_ram_per_node * 1024 - self.total_ram_per_node * 1024 * self.os_memory_percentage / 100,
                help="""
                - Provide the value of yarn.nodemananger.resource.memory-mb property in the `yarn-site.xml` file
                - Dataproc sets this value to 80-90% of the total memory depending on the machine type
                """
            ))

            self.yarn_scheduler_minimum_allocation_mb = st.number_input(
                "yarn.scheduler.minimum-allocation-mb", value=1,
                help="""
                - This controls the minimum memory in MB that the scheduler can allocate
                - This property acts like a step size while creating Yarn containers
                - The default value is 1 MiB in Dataproc
                - This value can be modified in the `yarn-site.xml` file
                - e.g., if yarn.scheduler.minimum-allocation-mb=2048 and the spark.executor.memory + overhead is 2049m, then \
                   the actual container size allocated by Yarn will be ceil(2049/2048)*2048 = 4096m
                """
            )
            self.yarn_cpu_vcores = self.cores_per_node
            self.reserve_core = st.radio("Reserve 1 core for OS daemon? Recommended if you are using YARN.",
                                         ["Yes", "No"])

            if self.capacity_scheduler == "Dominant Resource Calculator":
                self.oversubscribe_cpu = st.checkbox("Do you want to oversubscribe CPU?", help="""
                - This number can be greater than the actual vcores to oversubscribe the CPU.
                - It is recommended to reserve 1 core per node required for OS/Hadoop daemons
                - This property will take effect only when the DominantResourceCalculator is used
                - Read my blog at https://medium.com/better-programming/understanding-cpu-oversubscription-in-dataproc-hadoop-95eb92e4f45d
                """)
                if self.oversubscribe_cpu:
                    self.yarn_cpu_vcores = st.number_input(
                        "YARN CPU vCores", value=self.cores_per_node, disabled=False,
                        help="1 core should be reserved for OS daemons"
                    )
                else:
                    self.yarn_cpu_vcores = st.number_input(
                        "YARN CPU vCores", value=self.cores_per_node, disabled=True,
                        help="1 core should be reserved for OS daemons"
                    )

            self.yarn_cpu_vcores = self.yarn_cpu_vcores - 1 if self.reserve_core == "Yes" else self.yarn_cpu_vcores
            self.total_yarn_memory_mb = self.yarn_memory_mb * self.num_workers
